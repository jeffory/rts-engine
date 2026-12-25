/** Streaks of light between a gun and what it hits. One draw call. */

import * as THREE from "three";
import { BurstBuffer } from "./burst-buffer.ts";

const CAPACITY = 1024;

const VERTEX = /* glsl */ `
uniform float uTime;
attribute vec4 aFrom;
attribute vec4 aTo;
attribute vec4 aLook;
varying vec2 vAt;
varying vec3 vColour;
#include <fog_pars_vertex>
void main() {
  float speed = aTo.w;
  vec3 way = aTo.xyz - aFrom.xyz;
  float far = length(way);
  float gone = (uTime - aFrom.w) * speed;
  float size = 7.0;
  if (gone < 0.0 || speed <= 0.0 || gone - size > far) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  vec3 along = way / max(far, 0.001);
  float s = clamp(gone - size * position.y, 0.0, far);
  vec4 mvPosition = viewMatrix * vec4(aFrom.xyz + along * s, 1.0);
  vec3 seen = mat3(viewMatrix) * along;
  // Never thinner than about a pixel, or it would flicker from far away.
  float width = max(aLook.w, -mvPosition.z * 0.0011);
  vec2 aside = normalize(vec2(-seen.y, seen.x) + vec2(1e-5, 0.0));
  mvPosition.xy += aside * position.x * width;
  vAt = position.xy;
  vColour = aLook.rgb;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
varying vec2 vAt;
varying vec3 vColour;
#include <common>
#include <fog_pars_fragment>
void main() {
  // Brightest at the head, with a soft edge and a tail that fades.
  float glow = (1.0 - abs(vAt.x)) * pow(1.0 - vAt.y, 1.5);
  gl_FragColor = vec4(vColour, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  gl_FragColor = vec4(gl_FragColor.rgb * glow, 0.0);
}`;

type Point = readonly [x: number, y: number, z: number];

export class Tracers {
  readonly object: THREE.Mesh;
  readonly #buffer: BurstBuffer;
  readonly #time = { value: 0 };

  constructor() {
    // Across from -1 to 1, and from the head at 0 to the tail at 1.
    const shape = new THREE.PlaneGeometry(2, 1).translate(0, 0.5, 0);
    this.#buffer = new BurstBuffer(shape, ["aFrom", "aTo", "aLook"], CAPACITY);
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uTime: this.#time },
      fog: true,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });
    this.object = new THREE.Mesh(this.#buffer.geometry, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 4;
  }

  /** `speed` is in metres per second, `width` in metres. */
  add(from: Point, to: Point, speed: number, width: number, colour: THREE.Color, delay: number) {
    const { r, g, b } = colour;
    this.#buffer.add([...from, this.#time.value + delay], [...to, speed], [r, g, b, width]);
  }

  advance(seconds: number): void {
    this.#time.value += seconds;
  }

  clear(): void {
    this.#buffer.clear();
  }
}
