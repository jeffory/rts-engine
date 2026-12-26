/**
 * Smoke, dust, flying dirt and flashes. All of it is one draw call, or two while
 * there is smoke that blocks the view: what is behind that comes before it, and
 * the rest after it.
 */

import * as THREE from "three";
import { BurstBuffer } from "./burst-buffer.ts";
import { FIELD_FUNCTIONS, type SmokeField } from "./smoke/field.ts";

const CAPACITY = 6144;
const ORDER = 3;
/** Right after `SmokeBank`. */
const ORDER_OVER_SMOKE = 4.6;

export interface Particle {
  at: readonly [x: number, y: number, z: number];
  /** Metres per second. */
  speed: readonly [x: number, y: number, z: number];
  seconds: number;
  colour: THREE.Color;
  /** 1 hides what is behind it. */
  opacity: number;
  /** Metres across, and how much it grows per second. */
  size: number;
  grows?: number;
  /** Metres per second, per second. Smoke rises, so below zero for that. */
  gravity?: number;
  /** How fast the air slows it down, per second. */
  drag?: number;
  /** Gives light instead of being lit. */
  glows?: boolean;
  /** Seconds until it appears. */
  delay?: number;
}

const VERTEX = /* glsl */ `
uniform float uTime;
/** 1 for what is not behind smoke, and 0 for what is. */
uniform float uFront;
attribute vec4 aStart;
attribute vec4 aSpeed;
attribute vec4 aColour;
attribute vec4 aShape;
varying vec2 vAt;
varying vec4 vColour;
varying float vGlow;
varying float vSeed;
${FIELD_FUNCTIONS}
#include <fog_pars_vertex>
/** Whether some smoke lies between a place and the eye. It is never far above the ground. */
bool isBehindSmoke(vec3 at) {
  vec3 way = normalize(cameraPosition - at);
  for (float far = 0.0; far < 6.0; far += 1.5) {
    vec3 p = at + way * far;
    if (smokeAt(p.xz).x > 0.0 && p.y - smokeGroundAt(p.xz) < SMOKE_TOP - 0.5) return true;
  }
  return false;
}
void main() {
  float age = uTime - aStart.w;
  float life = aSpeed.w;
  if (age < 0.0 || age >= life) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float part = age / life;
  float drag = aShape.w;
  float reach = drag > 0.0 ? (1.0 - exp(-drag * age)) / drag : age;
  vec3 at = aStart.xyz + aSpeed.xyz * reach;
  at.y -= 0.5 * aShape.z * age * age;
  if ((smokeHow.y > 0.0 && isBehindSmoke(at)) == (uFront > 0.5)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vGlow = step(aColour.w, 0.0);
  float opacity = abs(aColour.w);
  // Dust comes up quickly and thins out slowly.
  opacity *= vGlow > 0.5 ? 1.0 - part * part : smoothstep(0.0, 0.05, part) * (1.0 - pow(part, 1.4));
  vColour = vec4(aColour.rgb, opacity);
  vSeed = fract(aStart.x * 7.31 + aStart.z * 3.17 + aStart.w * 11.7);
  float turn = vSeed * 6.283 + age * (vSeed - 0.5) * 0.8;
  float size = max(0.0, aShape.x + aShape.y * reach);
  // Growing clouds stay on top of the ground instead of being cut off by it.
  at.y += 0.3 * max(0.0, aShape.y * reach);
  vAt = position.xy * 2.0;
  vec2 corner = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * size;
  vec4 mvPosition = viewMatrix * vec4(at, 1.0);
  mvPosition.xy += corner;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uSun;
varying vec2 vAt;
varying vec4 vColour;
varying float vGlow;
varying float vSeed;
#include <common>
#include <fog_pars_fragment>
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  float r = length(vAt);
  if (r > 1.0) discard;
  vec2 lumps = vAt * 2.2 + vSeed * 37.0;
  float cloud = noise(lumps) * 0.65 + noise(lumps * 2.3) * 0.35;
  float body = smoothstep(1.0, 0.25, r + (cloud - 0.5) * 0.9);
  // As if it were a ball, lit by the sun from one side.
  vec3 out_ = vec3(vAt + (cloud - 0.5) * 0.5, sqrt(max(0.0, 1.0 - r * r)));
  float light = 0.6 + 0.55 * max(0.0, dot(normalize(out_), uSun));
  vec3 colour = vColour.rgb * mix(light, 1.0, vGlow);
  float opacity = vColour.a * mix(body, pow(1.0 - r, 1.6), vGlow);
  gl_FragColor = vec4(colour, opacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
  // Colours are multiplied out, so that light can be added in the same pass.
  gl_FragColor = vec4(gl_FragColor.rgb * opacity, opacity * (1.0 - vGlow));
}`;

export class Particles {
  readonly object = new THREE.Group();
  readonly #front: THREE.Mesh;
  readonly #behind: THREE.Mesh;
  readonly #smoke: SmokeField;
  readonly #sun: THREE.Vector3;
  readonly #buffer: BurstBuffer;
  readonly #time = { value: 0 };
  readonly #sunInView = { value: new THREE.Vector3() };

  constructor(sun: THREE.Vector3, smoke: SmokeField) {
    this.#sun = sun;
    this.#smoke = smoke;
    this.#buffer = new BurstBuffer(
      new THREE.PlaneGeometry(1, 1),
      ["aStart", "aSpeed", "aColour", "aShape"],
      CAPACITY,
    );
    this.#front = this.#mesh(1);
    this.#behind = this.#mesh(0);
    this.object.add(this.#front, this.#behind);
  }

  #mesh(front: 0 | 1): THREE.Mesh {
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...this.#smoke.uniforms,
        uTime: this.#time,
        uSun: this.#sunInView,
        uFront: { value: front },
      },
      fog: true,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.#buffer.geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = ORDER;
    return mesh;
  }

  add({ at, speed, seconds, colour, opacity, size, ...rest }: Particle): void {
    const { grows = 0, gravity = 0, drag = 0, glows = false, delay = 0 } = rest;
    this.#buffer.add(
      [...at, this.#time.value + delay],
      [...speed, seconds],
      [colour.r, colour.g, colour.b, glows ? -opacity : opacity],
      [size, grows, gravity, drag],
    );
  }

  advance(seconds: number, lens: THREE.Camera): void {
    this.#time.value += seconds;
    this.#sunInView.value.copy(this.#sun).transformDirection(lens.matrixWorldInverse);
    const smoky = this.#smoke.uniforms.smokeHow.value.y > 0;
    this.#behind.visible = smoky;
    this.#front.renderOrder = smoky ? ORDER_OVER_SMOKE : ORDER;
  }

  clear(): void {
    this.#buffer.clear();
  }
}
