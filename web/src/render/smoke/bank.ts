/**
 * Draws smoke as a thick white bank that rolls. One rectangle covers everything on
 * the screen that smoke may be in. For each point of it the look is followed down
 * to the smoke, and then through it to the ground.
 */

import * as THREE from "three";
import { SUN_DIRECTION } from "../atmosphere.ts";
import { FIELD_FUNCTIONS, FRAY_M, type SmokeField } from "./field.ts";
import { LUMPS_SIZE } from "./lumps.ts";

/** Lumps stick out above the top. */
export const LID_M = 5.4;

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
uniform mat4 projectionMatrix;
uniform sampler3D smokeLumps;
uniform vec3 smokeSun;
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
#endif
varying vec3 vWay;
#include <common>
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
  colour /= max(alpha, 1e-4);
  // It opens over whoever is in there.
  vec3 body = from + way * max(0.0, far - 0.9 / max(-way.y, 0.2));
  alpha *= 1.0 - 0.82 * smokeAt(body.xz).z;
  if (alpha < 0.004) discard;
  // The far side of the edge shows through a little.
  float inside = smokeAt((from + way * far).xz).x;
  float line = 0.3 * (1.0 - smoothstep(0.05, 0.05 + 1.5 * max(fwidth(inside), 1e-4), abs(inside)));
  colour = mix(colour, vec3(1.7, 1.55, 1.3), line);
  vec3 seen = (viewMatrix * vec4(from + way * first, 1.0)).xyz;
  // Whatever stands in front of the smoke hides it.
  gl_FragDepth = 0.5 - 0.5 * (projectionMatrix[2][2] * seen.z + projectionMatrix[3][2]) / seen.z;
  gl_FragColor = vec4(colour, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef USE_FOG
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-fogDensity * fogDensity * seen.z * seen.z));
  #endif
}`;

/** One corner of a cloud's shadow for each of these, in radii from its middle. */
const CORNERS = [-1, -1, 1, 1, 1, -1, -1, -1, -1, 1, 1, 1];
const SHADE_VERTEX = /* glsl */ `
varying vec2 vAt;
void main() {
  vAt = position.xz;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}`;
/** The shadow is that of something that light still gets through. */
const SHADE_FRAGMENT = /* glsl */ `
varying vec2 vAt;
${FIELD_FUNCTIONS}
void main() {
  float inside = smokeAt(vAt).x;
  if (inside < -0.3) discard;
  // Every second point, and at the edge every fourth. The blur makes an even half of that.
  vec2 odd = mod(floor(gl_FragCoord.xy), 2.0);
  if (odd.x != odd.y || (inside < 0.9 && odd.x > 0.0)) discard;
  gl_FragColor = vec4(1.0);
}`;

const MOST_SHADES = 64;
/** Half way up, so that the shadow does not come out from under the smoke. */
const SHADE_M = 3;

export class SmokeBank {
  readonly object = new THREE.Group();
  /** Until then smoke has no lumps. */
  readonly ready: Promise<void>;
  /** Of the rectangle that smoke may be in: its left, lower, right and upper end. */
  readonly #frame = new THREE.Vector4();
  readonly #look = new THREE.Matrix4();
  readonly #shades = new THREE.BufferAttribute(
    new Float32Array(CORNERS.length * MOST_SHADES * 1.5),
    3,
  );
  readonly #shade: THREE.Mesh;
  readonly #point = new THREE.Vector4();

  constructor(field: SmokeField) {
    const { texture, ready } = loadLumps();
    this.ready = ready;
    const shape = new THREE.BufferGeometry();
    const square = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]);
    shape.setAttribute("position", new THREE.BufferAttribute(square, 3));
    const bank = new THREE.Mesh(
      shape,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
          ...field.uniforms,
          smokeLumps: { value: texture },
          smokeSun: { value: SUN_DIRECTION },
          smokeFrame: { value: this.#frame },
          smokeLook: { value: this.#look },
        },
        fog: true,
        transparent: true,
        depthWrite: false,
      }),
    );
    // After dust and tracers behind it, and before marks that are on top of everything.
    bank.renderOrder = 4.5;

    const flat = new THREE.BufferGeometry();
    flat.setAttribute("position", this.#shades.setUsage(THREE.DynamicDrawUsage));
    this.#shade = new THREE.Mesh(
      flat,
      new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: false,
        shadowSide: THREE.DoubleSide,
      }),
    );
    this.#shade.castShadow = true;
    this.#shade.customDepthMaterial = new THREE.ShaderMaterial({
      vertexShader: SHADE_VERTEX,
      fragmentShader: SHADE_FRAGMENT,
      uniforms: field.uniforms,
    });
    // Both are always drawn, if only without any size, so that their shaders are
    // compiled while the page loads and not with the first smoke of a battle.
    for (const mesh of [bank, this.#shade]) mesh.frustumCulled = false;
    this.#shade.geometry.setDrawRange(0, 3);
    this.object.add(bank, this.#shade);
  }

  /** Forgets where there was smoke in the last frame. */
  start(lens: THREE.PerspectiveCamera): void {
    this.#frame.set(0, 0, 0, 0);
    this.#look.multiplyMatrices(lens.matrixWorld, lens.projectionMatrixInverse);
    this.#shade.geometry.setDrawRange(0, 0);
  }

  /** There may be smoke up to this far from here, on ground of these heights. */
  add(
    lens: THREE.PerspectiveCamera,
    { x, z }: { x: number; z: number },
    reach: number,
    low: number,
    high: number,
    levelAt: (x: number, z: number) => number,
  ): void {
    this.#cover(lens, x, z, reach + FRAY_M, low - 1, high + LID_M);
    const range = this.#shade.geometry.drawRange;
    if (range.count + CORNERS.length / 2 > this.#shades.count) return;
    for (let i = 0; i < CORNERS.length; i += 2) {
      const [px, pz] = [x + reach * (CORNERS[i] ?? 0), z + reach * (CORNERS[i + 1] ?? 0)];
      this.#shades.setXYZ(range.count++, px, levelAt(px, pz) + SHADE_M, pz);
    }
    this.#shades.needsUpdate = true;
  }

  /** Once all smoke has been added. */
  finish(): void {
    const { geometry } = this.#shade;
    if (geometry.drawRange.count > 0) return;
    this.#shades.array.fill(0, 0, 9);
    geometry.setDrawRange(0, 3);
  }

  /** Makes the rectangle as large as a box needs it. */
  #cover(
    lens: THREE.PerspectiveCamera,
    x: number,
    z: number,
    reach: number,
    low: number,
    high: number,
  ): void {
    const [from, to] = [new THREE.Vector2(1, 1), new THREE.Vector2(-1, -1)];
    for (let i = 0; i < 8; i++) {
      const [px, pz] = [x + (i & 1 ? reach : -reach), z + (i & 2 ? reach : -reach)];
      const point = this.#point.set(px, i & 4 ? high : low, pz, 1);
      point.applyMatrix4(lens.matrixWorldInverse).applyMatrix4(lens.projectionMatrix);
      if (point.w < 0.1) {
        this.#frame.set(-1, -1, 1, 1);
        return;
      }
      const at = new THREE.Vector2(point.x / point.w, point.y / point.w);
      from.min(at);
      to.max(at);
    }
    from.clampScalar(-1, 1);
    to.clampScalar(-1, 1);
    if (from.x >= to.x || from.y >= to.y) return;
    const { x: left, y: bottom, z: right, w: top } = this.#frame;
    if (left === right) this.#frame.set(from.x, from.y, to.x, to.y);
    else {
      this.#frame.set(
        Math.min(left, from.x),
        Math.min(bottom, from.y),
        Math.max(right, to.x),
        Math.max(top, to.y),
      );
    }
  }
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
