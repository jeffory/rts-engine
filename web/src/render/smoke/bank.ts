/**
 * Draws smoke as a thick white bank that rolls. One rectangle covers everything on
 * the screen that smoke may be in. What it looks like there comes from a coarser
 * picture (`march.ts`), and is laid over the screen here.
 */

import * as THREE from "three";
import { FIELD_FUNCTIONS, FRAY_M, type SmokeField } from "./field.ts";
import { LID_M, SmokeMarch, square } from "./march.ts";

const VERTEX = /* glsl */ `
uniform vec4 smokeFrame;
varying vec2 vAt;
void main() {
  vec2 at = mix(smokeFrame.xy, smokeFrame.zw, position.xy);
  vAt = 0.5 + 0.5 * at;
  gl_Position = vec4(at, 0.0, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform highp sampler2D smokeColour, smokePlace;
uniform mat4 projectionMatrix;
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
#endif
varying vec2 vAt;
#include <common>

void main() {
  // The four points around this one, and how much each of them counts.
  ivec2 last = textureSize(smokeColour, 0) - 1;
  vec2 at = vAt * vec2(last + 1) - 0.5, part = fract(at);
  vec4 shares = vec4((1.0 - part.x) * (1.0 - part.y), part.x * (1.0 - part.y),
    (1.0 - part.x) * part.y, part.x * part.y);
  // The grain in there is even over any three by three points, and gone in their mean.
  vec2 half_ = 0.5 / vec2(last + 1);
  vec4 mixed = 0.25 * (textureLod(smokeColour, vAt - half_, 0.0) + textureLod(smokeColour, vAt + half_, 0.0)
    + textureLod(smokeColour, vAt + vec2(half_.x, -half_.y), 0.0) + textureLod(smokeColour, vAt + vec2(-half_.x, half_.y), 0.0));
  vec2 places[4];
  float most = 0.0, near = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 point = clamp(ivec2(floor(at)) + ivec2(i & 1, i >> 1), ivec2(0), last);
    places[i] = texelFetch(smokePlace, point, 0).rg;
    if (places[i].x > 0.0 && shares[i] > most) { most = shares[i]; near = places[i].x; }
  }
  if (most <= 0.0 || mixed.a < 0.004) discard;
  // A bank further back is no neighbour of the one in front of it.
  vec3 place = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    if (places[i].x > 0.0 && abs(places[i].x - near) < 2.0) place += shares[i] * vec3(places[i], 1.0);
  }
  float away = place.x / place.z, inside = place.y / place.z;
  vec3 colour = mixed.rgb / mixed.a;
  // The far side of the edge shows through a little.
  float line = 0.3 * (1.0 - smoothstep(0.05, 0.05 + 1.5 * max(fwidth(inside), 1e-4), abs(inside)));
  colour = mix(colour, vec3(1.7, 1.55, 1.3), line);
  // Whatever stands in front of the smoke hides it.
  gl_FragDepth = 0.5 + 0.5 * (projectionMatrix[3][2] / away - projectionMatrix[2][2]);
  gl_FragColor = vec4(colour, mixed.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #ifdef USE_FOG
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, 1.0 - exp(-fogDensity * fogDensity * away * away));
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
  readonly #march: SmokeMarch;
  readonly #shades = new THREE.BufferAttribute(
    new Float32Array(CORNERS.length * MOST_SHADES * 1.5),
    3,
  );
  readonly #shade: THREE.Mesh;
  readonly #point = new THREE.Vector4();

  constructor(field: SmokeField) {
    this.#march = new SmokeMarch(field, this.#frame);
    this.ready = this.#march.ready;
    const bank = new THREE.Mesh(
      square(),
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
          ...this.#march.uniforms,
          smokeFrame: { value: this.#frame },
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
  start(): void {
    this.#frame.set(0, 0, 0, 0);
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

  /** Before anything else is drawn. */
  draw(renderer: THREE.WebGLRenderer, lens: THREE.PerspectiveCamera): void {
    this.#march.draw(renderer, lens);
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
