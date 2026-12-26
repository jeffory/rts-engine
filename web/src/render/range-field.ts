/**
 * Shows on the ground how far somebody can shoot. For every metre of the map a
 * texture holds how far it is from the edge, and the ground's own shader paints
 * the edge from that. So the ground costs the same for one squad as for all.
 */

import * as THREE from "three";
import { NUMBERS, type Reaches } from "../ranges/reaches.ts";

/** Points along a side of the texture. Edges are drawn far finer than that. */
const MOST_POINTS = 1024;
/** So far outside of a range its distance is known. */
const MARGIN = 4;
/** What the texture says about ground that is further away than that. */
const FAR = 1000;
/** The present ranges, while there are others to compare with. */
const BEHIND = 0.4;

const VERTEX = /* glsl */ `
precision highp float;
uniform float size;
in vec3 position; in vec4 place; in vec4 way;
out vec2 at; flat out vec4 vPlace; flat out vec3 vWay;
void main() {
  // Nobody is anywhere with a negative range. It is there to have a shader ready.
  at = position.xy * max(0.0, place.z + ${MARGIN.toFixed(1)});
  vPlace = place; vWay = way.xyz;
  gl_Position = vec4((place.xy + at) / size * 2.0 - 1.0, 0.0, 1.0);
}`;

/** `Reaches.outsideOf` in the language of the graphics card. */
const FRAGMENT = /* glsl */ `
precision highp float;
in vec2 at; flat in vec4 vPlace; flat in vec3 vWay;
out vec4 field;
void main() {
  float away = length(at), range = vPlace.z, least = vPlace.w, half_ = vWay.z;
  float off = max(away - range, least > 0.0 ? least - away : -range);
  if (half_ < 3.1415) {
    float ahead = dot(at, vWay.xy), beside = abs(at.y * vWay.x - at.x * vWay.y);
    vec2 edge = vec2(sin(half_), cos(half_));
    float along = clamp(beside * edge.x + ahead * edge.y, 0.0, range);
    float aside = length(vec2(beside, ahead) - edge * along);
    off = max(off, beside * edge.y - ahead * edge.x > 0.0 ? aside : -aside);
  }
  field = vec4(off, least > 0.0 ? vec2(off, away - least) : vec2(${FAR.toFixed(1)}), 1.0);
}`;

/** The distances from the edge of one lot of ranges. */
class Field {
  /**
   * Red is how far it is to anywhere that somebody can hit, negative inside.
   * Green is the same for those who cannot hit what is close, and blue how far
   * it is to where it would be too close for one of them.
   */
  target = new THREE.WebGLRenderTarget(1, 1);
  readonly #geometry = new THREE.InstancedBufferGeometry();
  readonly #scene = new THREE.Scene();
  readonly #camera = new THREE.Camera();
  readonly #size = { value: 1 };
  #buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(0), NUMBERS);
  /** What is in the texture. */
  #count = 0;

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
      // Of all who could shoot, the nearest counts.
      blending: THREE.CustomBlending,
      blendEquation: THREE.MinEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.#geometry, paint);
    mesh.frustumCulled = false;
    this.#scene.add(mesh);
    this.#scene.background = new THREE.Color(FAR, FAR, FAR);
  }

  setMap(size: number): void {
    this.#size.value = size;
    const points = Math.min(MOST_POINTS, size);
    this.target.dispose();
    this.target = new THREE.WebGLRenderTarget(points, points, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
    });
  }

  /** Draws nobody, so that nothing is new to the graphics card later on. */
  prepare(renderer: THREE.WebGLRenderer): void {
    this.#buffer.array.fill(-FAR, 0, NUMBERS);
    this.#draw(renderer, 1);
  }

  /** Only if there is something new. */
  draw(renderer: THREE.WebGLRenderer, { count, numbers }: Reaches): void {
    if (NUMBERS * count > this.#buffer.array.length) this.#makeRoom(2 * count);
    const { array } = this.#buffer;
    let same = count === this.#count;
    for (let i = 0; i < NUMBERS * count; i++) {
      const number = numbers[i] ?? 0;
      if (array[i] === number) continue;
      array[i] = number;
      same = false;
    }
    if (!same) this.#draw(renderer, count);
  }

  #draw(renderer: THREE.WebGLRenderer, count: number): void {
    this.#count = count;
    this.#geometry.instanceCount = count;
    this.#buffer.clearUpdateRanges();
    this.#buffer.addUpdateRange(0, NUMBERS * count);
    this.#buffer.needsUpdate = true;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target);
    renderer.render(this.#scene, this.#camera);
    renderer.setRenderTarget(before);
  }

  #makeRoom(count: number): void {
    this.#buffer = new THREE.InstancedInterleavedBuffer(new Float32Array(NUMBERS * count), NUMBERS);
    this.#buffer.setUsage(THREE.DynamicDrawUsage);
    this.#geometry.dispose();
    this.#geometry.setAttribute("place", new THREE.InterleavedBufferAttribute(this.#buffer, 4, 0));
    this.#geometry.setAttribute("way", new THREE.InterleavedBufferAttribute(this.#buffer, 4, 4));
  }
}

export class RangeField {
  /** For the ground's shader. */
  readonly uniforms = {
    rangesNow: { value: null as THREE.Texture | null },
    rangesNext: { value: null as THREE.Texture | null },
    /** How strong each of them is, and how large the map is. */
    rangesShown: { value: new THREE.Vector3() },
  };
  readonly #now = new Field();
  readonly #next = new Field();
  #shown: { now: Reaches | undefined; next: Reaches | undefined } = {
    now: undefined,
    next: undefined,
  };
  #prepared = false;

  setMap(size: number): void {
    this.#now.setMap(size);
    this.#next.setMap(size);
    this.uniforms.rangesNow.value = this.#now.target.texture;
    this.uniforms.rangesNext.value = this.#next.target.texture;
    this.uniforms.rangesShown.value.set(0, 0, size);
    this.#prepared = false;
  }

  /** What to show: how far they can shoot, and how far after an order. */
  show(now: Reaches | undefined, next: Reaches | undefined): void {
    this.#shown = { now, next };
  }

  /** Before the ground is drawn. */
  draw(renderer: THREE.WebGLRenderer): void {
    if (!this.#prepared) {
      this.#prepared = true;
      this.#now.prepare(renderer);
      this.#next.prepare(renderer);
    }
    const { now, next } = this.#shown;
    const strength = this.uniforms.rangesShown.value;
    strength.x = now ? (next ? BEHIND : 1) : 0;
    strength.y = next ? 1 : 0;
    if (now) this.#now.draw(renderer, now);
    if (next) this.#next.draw(renderer, next);
  }

  /**
   * What the graphics card has now, to be asked for the red, green and blue of
   * any point. For tests. It is fetched all at once, since the page waits for
   * the card each time.
   */
  read(renderer: THREE.WebGLRenderer, which: "now" | "next"): (x: number, z: number) => number[] {
    const { target } = which === "now" ? this.#now : this.#next;
    const { width, height } = target;
    const half = new Uint16Array(4 * width * height);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, half);
    const at = (v: number) => Math.floor((v / this.uniforms.rangesShown.value.z) * width);
    return (x, z) => {
      const start = 4 * (at(z) * width + at(x));
      return Array.from(half.subarray(start, start + 3), (v) => THREE.DataUtils.fromHalfFloat(v));
    };
  }
}

/** Goes into the ground's shader, which has `vGround` and `vUp`. */
export const RANGE_FUNCTIONS = /* glsl */ `
uniform sampler2D rangesNow, rangesNext;
uniform vec3 rangesShown;

/** How far it is to where somebody can shoot, and out of where it is too close. */
vec2 rangeAt(sampler2D field, vec2 at) {
  vec3 found = textureLod(field, at, 0.0).rgb;
  return vec2(found.r, min(-found.b, found.g));
}

/** An edge where the distance is nothing, with a glow on the side below that. */
void paintEdge(inout vec3 ground, vec3 tone, float off, vec2 slope, vec2 glow, float line, vec3 dx, vec3 dy) {
  // A line is as wide on a slope as on level ground.
  vec3 up = normalize(vUp), out_ = vec3(slope.x, 0.0, slope.y) / max(length(slope), 1e-4);
  vec3 on = out_ - up * dot(out_, up);
  float steep = max(length(on), 0.08);
  on /= steep;
  float pixel = max(abs(dot(on, dx)) + abs(dot(on, dy)), 1e-4);
  float soft = off < 0.0 ? exp(off / glow.x) * glow.y : 0.0;
  float hard = (max(0.12, pixel * 1.3) * 0.5 - abs(off) / steep) / pixel + 0.5;
  ground = mix(ground, tone, soft);
  ground = mix(ground, tone, clamp(hard, 0.0, 1.0) * line);
}

void paintRange(inout vec3 ground, sampler2D field, vec3 tone, float strength, vec3 dx, vec3 dy) {
  vec2 at = vGround.xz / rangesShown.z;
  vec2 off = rangeAt(field, at);
  if (min(off.x, off.y) > 3.0) return;
  vec2 point = vec2(1.0 / float(textureSize(field, 0).x), 0.0);
  vec2 east = rangeAt(field, at + point.xy) - rangeAt(field, at - point.xy);
  vec2 south = rangeAt(field, at + point.yx) - rangeAt(field, at - point.yx);
  // First where only some of them can shoot, since the others are closer than a mortar can.
  paintEdge(ground, tone, off.y, vec2(east.y, south.y), vec2(2.5, 0.2 * strength), 0.45 * strength, dx, dy);
  paintEdge(ground, tone, off.x, vec2(east.x, south.x), vec2(6.0, 0.42 * strength), 0.85 * strength, dx, dy);
}

void paintRanges(inout vec3 ground) {
  vec3 dx = dFdx(vGround), dy = dFdy(vGround);
  if (rangesShown.x > 0.0) paintRange(ground, rangesNow, vec3(0.965, 0.945, 0.886), rangesShown.x, dx, dy);
  if (rangesShown.y > 0.0) paintRange(ground, rangesNext, vec3(1.0, 0.71, 0.18), rangesShown.y, dx, dy);
}`;
