/**
 * A picture of the map from above, from which smoke is drawn: how far every
 * point is inside the smoke, what is left of it in the air, and where people are
 * who show through it. It is painted by the graphics card, so many clouds that
 * spread at once cost the page nothing.
 */

import * as THREE from "three";
import type { Drawn } from "./clouds.ts";

const POINTS_PER_METRE = 2;
const MOST_POINTS = 1024;
/** So far outside the distance is still known. Added to all, so that 0 is nowhere near. */
export const KNOWN_M = 8;
/** The drawn body may stick out of the edge this far. */
export const FRAY_M = 1.8;
/** Wisps reach further out than the cloud that they are left of. */
const WISPS_M = 2;
/** For each cloud and each person: place and radius, then the rest. */
const NUMBERS = 8;
const CLOUD = 0;
const PERSON = 1;

/** Reads the picture. Everything that has to do with smoke uses this. */
export const FIELD_FUNCTIONS = /* glsl */ `
uniform highp sampler2D smokeField, smokeGround;
/** The size of the map, whether there is any smoke, the seconds for the wind, and the highest point of it. */
uniform highp vec4 smokeHow;
const float SMOKE_TOP = 4.5;
float smokeGroundAt(vec2 at) { return textureLod(smokeGround, at / smokeHow.x, 0.0).r; }
/** Metres inside the edge, what is left in the air, and how much somebody shows through. */
vec3 smokeAt(vec2 at) {
  vec3 f = textureLod(smokeField, at / smokeHow.x, 0.0).rgb;
  return vec3(f.r - ${KNOWN_M.toFixed(1)}, f.gb);
}`;

const VERTEX = /* glsl */ `
precision highp float;
uniform float size;
in vec3 position; in vec4 place; in vec4 more;
out vec2 at; flat out vec4 vPlace; flat out vec4 vMore;
void main() {
  float reach = place.w > 0.5 ? place.z : max(place.z + ${KNOWN_M.toFixed(1)}, more.y + ${WISPS_M.toFixed(1)});
  // Nobody is anywhere with a negative radius. It is there to have a shader ready.
  at = position.xy * max(0.0, reach);
  vPlace = place; vMore = more;
  gl_Position = vec4((place.xy + at) / size * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
precision highp float;
in vec2 at; flat in vec4 vPlace; flat in vec4 vMore;
out vec4 field;
float inside(float metres) { return max(0.0, metres + ${KNOWN_M.toFixed(1)}); }
void main() {
  float away = length(at), radius = vPlace.z, wisps = vMore.x, wide = vMore.y;
  if (vPlace.w > 0.5) {
    field = vec4(0.0, 0.0, clamp((radius - away) / 1.3, 0.0, 1.0), 1.0);
    return;
  }
  field = vec4(0.0, 0.0, 0.0, 1.0);
  if (radius > 0.0) field.r = inside(radius - away);
  if (wisps > 0.0) {
    float off = wide + ${WISPS_M.toFixed(1)} - away;
    // As if there were some a little further out, or looks would go past it.
    field.r = max(field.r, inside(min(off, 0.0) - ${(FRAY_M + 0.1).toFixed(1)}));
    field.g = wisps * clamp(off / 4.0, 0.0, 1.0);
  }
}`;

export class SmokeField {
  /** For the shaders that have `FIELD_FUNCTIONS`. */
  readonly uniforms = {
    smokeField: { value: null as THREE.Texture | null },
    smokeGround: { value: null as THREE.Texture | null },
    smokeHow: { value: new THREE.Vector4(1, 0, 0, 0) },
  };
  #target = new THREE.WebGLRenderTarget(1, 1);
  readonly #geometry = new THREE.InstancedBufferGeometry();
  readonly #scene = new THREE.Scene();
  readonly #camera = new THREE.Camera();
  readonly #size = { value: 1 };
  #buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(0), NUMBERS);
  #count = 0;
  /** Nothing is in the picture, and that is right. */
  #empty = false;

  constructor() {
    const square = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
    this.#geometry.setAttribute("position", new THREE.BufferAttribute(square, 3));
    this.#geometry.setIndex([0, 1, 2, 0, 2, 3]);
    this.#makeRoom(512);
    const paint = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { size: this.#size },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      // Whoever is deepest inside of any cloud is that deep in the smoke.
      blending: THREE.CustomBlending,
      blendEquation: THREE.MaxEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.#geometry, paint);
    mesh.frustumCulled = false;
    this.#scene.add(mesh);
    this.#scene.background = new THREE.Color(0, 0, 0);
  }

  setMap(size: number): void {
    this.#size.value = this.uniforms.smokeHow.value.x = size;
    const points = Math.min(MOST_POINTS, size * POINTS_PER_METRE);
    this.#target.dispose();
    this.#target = new THREE.WebGLRenderTarget(points, points, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      // With bytes the edge would have corners.
      type: THREE.HalfFloatType,
    });
    this.uniforms.smokeField.value = this.#target.texture;
    this.#empty = false;
  }

  /** Forgets everything that was added for the last picture. */
  start(): void {
    this.#count = 0;
  }

  addCloud({ x, z, radius, wide, wisps }: Drawn): void {
    this.#add(x, z, radius, CLOUD, wisps, wide);
  }

  /** Somebody shows through the smoke this far round them. */
  addPerson(x: number, z: number, radius: number): void {
    this.#add(x, z, radius, PERSON);
  }

  /** Before anything that uses it is drawn. */
  draw(renderer: THREE.WebGLRenderer): void {
    if (this.#count === 0 && this.#empty) return;
    this.#empty = this.#count === 0;
    // An empty one all the same, so that nothing is new to the graphics card later on.
    if (this.#empty) this.#add(0, 0, -2 * KNOWN_M, CLOUD, 0, -2 * KNOWN_M);
    this.#geometry.instanceCount = this.#count;
    this.#buffer.clearUpdateRanges();
    this.#buffer.addUpdateRange(0, NUMBERS * this.#count);
    this.#buffer.needsUpdate = true;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.#target);
    renderer.render(this.#scene, this.#camera);
    renderer.setRenderTarget(before);
  }

  /** What the graphics card has for a place: inside, left and shown through. For tests. */
  read(renderer: THREE.WebGLRenderer, x: number, z: number): [number, number, number] {
    const pixel = new Uint16Array(4);
    const at = (v: number) => Math.floor((v / this.#size.value) * this.#target.width);
    renderer.readRenderTargetPixels(this.#target, at(x), at(z), 1, 1, pixel);
    const [r = 0, g = 0, b = 0] = Array.from(pixel, THREE.DataUtils.fromHalfFloat);
    return [r - KNOWN_M, g, b];
  }

  #add(...numbers: readonly number[]): void {
    const at = NUMBERS * this.#count;
    if (at + NUMBERS > this.#buffer.array.length) this.#makeRoom(4 * this.#count);
    this.#buffer.array.set(numbers, at);
    this.#count++;
  }

  #makeRoom(count: number): void {
    const before = this.#buffer.array;
    this.#buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(NUMBERS * count), NUMBERS);
    this.#buffer.array.set(before);
    this.#buffer.setUsage(THREE.DynamicDrawUsage);
    this.#geometry.dispose();
    this.#geometry.setAttribute("place", new THREE.InterleavedBufferAttribute(this.#buffer, 4, 0));
    this.#geometry.setAttribute("more", new THREE.InterleavedBufferAttribute(this.#buffer, 4, 4));
  }
}
