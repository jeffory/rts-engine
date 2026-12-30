/**
 * Works out what smoke looks like, in a picture of its own with half as many points
 * each way. For each point the look is followed down to the smoke, and then through it
 * to the ground. That is by far the most work in a picture with smoke, and smoke has
 * nothing in it that is as small as one point.
 */

import * as THREE from "three";
import { SUN_DIRECTION } from "../atmosphere.ts";
import { FIELD_FUNCTIONS, FRAY_M, type SmokeField } from "./field.ts";
import { LUMPS_SIZE } from "./lumps.ts";

/** Lumps stick out above the top. */
export const LID_M = 5.4;
/** One point of this picture for so many of the screen, each way. */
const COARSER = 2;

const VERTEX = /* glsl */ `
uniform vec4 smokeFrame;
uniform mat4 smokeLook;
varying vec3 vWay;
void main() {
  vec2 at = mix(smokeFrame.xy, smokeFrame.zw, position.xy);
  vec4 far = smokeLook * vec4(at, 1.0, 1.0);
  vWay = far.xyz / far.w - cameraPosition;
  gl_Position = vec4(at, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
#define STEPS 18
precision highp sampler3D;
uniform sampler3D smokeLumps;
uniform vec3 smokeSun;
varying vec3 vWay;
layout(location = 0) out vec4 smokeColour;
/** How far away it begins, and how far inside the edge the ground behind it is. */
layout(location = 1) out vec4 smokePlace;
${FIELD_FUNCTIONS}

/** How far it is along a look to where it comes into smoke, or less than nothing. */
float toSmoke(vec3 way) {
  float down = max(-way.y, 1e-3), flat_ = max(length(way.xz), 1e-3);
  float t = max(1.0, (cameraPosition.y - smokeHow.w) / down);
  if (way.y >= 0.0 && cameraPosition.y > smokeHow.w) return -1.0;
  for (int i = 0; i < 28; i++) {
    vec3 p = cameraPosition + way * t;
    float up = p.y - smokeGroundAt(p.xz);
    if (up < -0.6) return -1.0;
    vec3 field = smokeAt(p.xz);
    // The least that is left to go until it is above some, and until it is low enough.
    float aside = (-${(FRAY_M + 0.15).toFixed(2)} - field.x) / flat_;
    float above = 0.85 * (up - ${LID_M.toFixed(1)}) / down;
    if (max(aside, above) <= 0.0) return t;
    t += max(max(aside, above), 0.15);
  }
  return -1.0;
}
/** How far the ground is along a look. */
float toGround(vec3 from, vec3 way) {
  float down = max(-way.y, 0.12), t = (from.y - smokeGroundAt(from.xz)) / down;
  for (int i = 0; i < 4; i++) {
    vec3 p = from + way * t;
    t += 0.85 * (p.y - smokeGroundAt(p.xz)) / down;
  }
  return max(t, 0.0);
}
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

/** Metres below the surface of the smoke, which is lumpy. */
float bodyAt(vec3 p, out float up, out float left) {
  vec3 field = smokeAt(p.xz);
  up = p.y - smokeGroundAt(p.xz);
  left = field.y;
  if (field.x < -${FRAY_M.toFixed(1)}) return -2.0;
  vec3 drift = vec3(0.32, -0.2, 0.18) * smokeHow.z;
  float big = textureLod(smokeLumps, (p + drift) / vec3(21.0, 15.0, 21.0), 0.0).r;
  float fine = textureLod(smokeLumps, (p + drift * 1.6) / 7.3, 0.0).r;
  // Lower at the edge, like a heap.
  float top = SMOKE_TOP * (0.42 + 0.58 * smoothstep(-0.4, 3.4, field.x)) * (0.72 + 0.5 * big);
  return min(field.x + 0.75, top - up) + (big - 0.55) * 1.7 + (fine - 0.5) * 1.25;
}

/** How much of the light a metre of it takes, or nothing where there is none. */
float thickAt(vec3 p, out float up) {
  float left, thick = clamp(bodyAt(p, up, left) * 1.6, 0.0, 1.0) * 1.7;
  if (left <= 0.0) return thick;
  float wisp = smoothstep(0.42, 0.8, textureLod(smokeLumps, p / 13.0, 0.0).r);
  return max(thick, left * 0.22 * wisp * smoothstep(SMOKE_TOP, 1.0, up));
}

void main() {
  vec3 way = normalize(vWay);
  float start = toSmoke(way);
  if (start < 0.0) discard;
  vec3 from = cameraPosition + way * start;
  float far = toGround(from, way), pace = min(far, 26.0) / float(STEPS);
  float t = pace * grain(gl_FragCoord.xy), first = -1.0, alpha = 0.0;
  vec3 colour = vec3(0.0);
  for (int i = 0; i < STEPS; i++, t += pace) {
    vec3 p = from + way * t;
    float up, a, b;
    float thick = thickAt(p, up);
    if (thick <= 0.0) continue;
    if (first < 0.0) {
      // Where exactly it begins, or whatever stands in it would have a dotted edge.
      first = t;
      for (float half_ = 0.5 * pace; half_ > 0.06 * pace; half_ *= 0.5) {
        first += thickAt(from + way * first, a) > 0.0 ? -half_ : half_;
      }
      first = max(first, 0.0);
    }
    // How much smoke there is on the way to the sun, which is low.
    float near = clamp(bodyAt(p + smokeSun * 0.8, a, b) + 0.15, 0.0, 1.6);
    float further = clamp(bodyAt(p + smokeSun * 2.4, a, b) + 0.2, 0.0, 2.4);
    float sun = exp(-2.3 * near - 0.95 * further);
    float high = clamp(up / SMOKE_TOP, 0.0, 1.0);
    vec3 sky = mix(vec3(0.150, 0.132, 0.118), vec3(0.300, 0.290, 0.292), high);
    float part = (1.0 - exp(-thick * pace)) * (1.0 - alpha);
    colour += (vec3(1.50, 1.05, 0.66) * sun + sky) * part;
    alpha += part;
    if (alpha > 0.985) break;
  }
  float shown = alpha;
  // It opens over whoever is in there.
  vec3 body = from + way * max(0.0, far - 0.9 / max(-way.y, 0.2));
  alpha *= 1.0 - 0.82 * smokeAt(body.xz).z;
  if (alpha < 0.004) discard;
  // As much light as comes through to the eye, so that neighbours can be mixed.
  smokeColour = vec4(colour * alpha / max(shown, 1e-4), alpha);
  vec3 seen = (viewMatrix * vec4(from + way * first, 1.0)).xyz;
  smokePlace = vec4(-seen.z, smokeAt((from + way * far).xz).x, 0.0, 0.0);
}`;

export class SmokeMarch {
  /** Until then smoke has no lumps. */
  readonly ready: Promise<void>;
  /** For whoever lays the picture over the screen. */
  readonly uniforms: { smokeColour: THREE.IUniform; smokePlace: THREE.IUniform };
  readonly #target = new THREE.WebGLRenderTarget(1, 1, {
    count: 2,
    type: THREE.HalfFloatType,
    // Neighbours without smoke are nowhere, so places are not mixed with theirs.
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
  });
  readonly #scene = new THREE.Scene();
  readonly #camera = new THREE.Camera();
  readonly #look = new THREE.Matrix4();
  readonly #frame: THREE.Vector4;
  readonly #size = new THREE.Vector2();
  readonly #clear = new THREE.Color();
  /** Nothing is in the picture, and that is right. */
  #empty = false;

  /** `frame` is the rectangle that smoke may be in: its left, lower, right and upper end. */
  constructor(field: SmokeField, frame: THREE.Vector4) {
    this.#frame = frame;
    const { texture, ready } = loadLumps();
    this.ready = ready;
    const [colour, place] = this.#target.textures;
    if (colour) colour.minFilter = colour.magFilter = THREE.LinearFilter;
    this.uniforms = { smokeColour: { value: colour }, smokePlace: { value: place } };
    const mesh = new THREE.Mesh(
      square(),
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          ...field.uniforms,
          smokeLumps: { value: texture },
          smokeSun: { value: SUN_DIRECTION },
          smokeFrame: { value: frame },
          smokeLook: { value: this.#look },
        },
        blending: THREE.NoBlending,
        depthTest: false,
        depthWrite: false,
      }),
    );
    mesh.frustumCulled = false;
    this.#scene.add(mesh);
  }

  /** Before anything that uses it is drawn, as seen through this lens. */
  draw(renderer: THREE.WebGLRenderer, lens: THREE.PerspectiveCamera): void {
    const none = this.#frame.x === this.#frame.z;
    // An empty one all the same, so that nothing is new to the graphics card later on.
    if (none && this.#empty) return;
    this.#empty = none;
    const { x, y } = renderer.getDrawingBufferSize(this.#size);
    this.#target.setSize(Math.ceil(x / COARSER), Math.ceil(y / COARSER));
    this.#look.multiplyMatrices(lens.matrixWorld, lens.projectionMatrixInverse);
    this.#camera.position.setFromMatrixPosition(lens.matrixWorld);
    this.#camera.quaternion.copy(lens.quaternion);
    const [before, alpha] = [renderer.getRenderTarget(), renderer.getClearAlpha()];
    renderer.getClearColor(this.#clear);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this.#target);
    renderer.render(this.#scene, this.#camera);
    renderer.setRenderTarget(before);
    renderer.setClearColor(this.#clear, alpha);
  }
}

/** From nothing to one, both ways. */
export function square(): THREE.BufferGeometry {
  const corners = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]);
  return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(corners, 3));
}

function loadLumps(): { texture: THREE.Data3DTexture; ready: Promise<void> } {
  const size = LUMPS_SIZE;
  const texture = new THREE.Data3DTexture(new Uint8Array(size ** 3), size, size, size);
  texture.format = THREE.RedFormat;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  const worker = new Worker(new URL("./lumps.worker.ts", import.meta.url), { type: "module" });
  const ready = new Promise<void>((resolve, reject) => {
    worker.onmessage = ({ data }: MessageEvent<Uint8Array<ArrayBuffer>>) => {
      texture.image.data = data;
      texture.needsUpdate = true;
      worker.terminate();
      resolve();
    };
    worker.onerror = (event) => reject(new Error(`smoke: ${event.message}`));
  });
  return { texture, ready };
}
