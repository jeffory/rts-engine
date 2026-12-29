/** Spikes of bone that fly, and stay in the ground for a while if they miss. One draw call. */

import * as THREE from "three";
import { BurstBuffer } from "./burst-buffer.ts";

const CAPACITY = 256;
/** For how long they stand in the ground. */
const STAYS_SECONDS = 7;
const BONE = new THREE.Color(0xcfc19c);

const VERTEX = /* glsl */ `
uniform float uTime;
attribute vec4 aFrom;
attribute vec4 aTo;
attribute vec4 aLook;
varying vec3 vNormal;
varying float vAlong;
#include <fog_pars_vertex>
void main() {
  float speed = aTo.w;
  float gone = uTime - aFrom.w;
  vec3 way = aTo.xyz - aFrom.xyz;
  float needs = length(way) / max(speed, 0.001);
  float left = needs + aLook.x - gone;
  if (gone < 0.0 || speed <= 0.0 || left <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float s = min(gone / max(needs, 0.001), 1.0);
  vec3 dir = normalize(way);
  vec3 tip = mix(aFrom.xyz, aTo.xyz, s);
  // The tip is in the ground, and in the end the rest of it follows.
  float gets = gone < needs ? 0.0 : mix(1.0, 0.3, clamp(left, 0.0, 1.0));
  tip += dir * gets * aLook.y;
  vec3 side = normalize(cross(dir, vec3(0.0, 1.0, 0.001)));
  vec3 other = cross(side, dir);
  float away = length((viewMatrix * vec4(tip, 1.0)).xyz);
  // Never thinner than about a pixel, or it would flicker from far away.
  float radius = max(aLook.z, away * 0.0009);
  vec3 at = tip + dir * (position.y - 1.0) * aLook.y
    + (side * position.x + other * position.z) * radius;
  vNormal = side * normal.x + other * normal.z + dir * normal.y * 0.2;
  vAlong = position.y;
  vec4 mvPosition = viewMatrix * vec4(at, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
uniform vec3 uSun;
uniform vec3 uBone;
varying vec3 vNormal;
varying float vAlong;
#include <common>
#include <fog_pars_fragment>
void main() {
  float light = 0.5 + 1.1 * max(dot(normalize(vNormal), uSun), 0.0);
  // Darker where it was torn out.
  gl_FragColor = vec4(uBone * light * mix(0.45, 1.0, smoothstep(0.0, 0.4, vAlong)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

type Point = readonly [x: number, y: number, z: number];

export class Spikes {
  readonly object: THREE.Mesh;
  readonly #buffer: BurstBuffer;
  readonly #time = { value: 0 };

  constructor(sun: THREE.Vector3) {
    // From the torn end at 0 to the tip at 1, a little thicker than wide.
    const outline = [
      [0, 0],
      [0.7, 0.02],
      [1, 0.22],
      [0.6, 0.65],
      [0, 1],
    ].map(([r = 0, y = 0]) => new THREE.Vector2(r, y));
    const shape = new THREE.LatheGeometry(outline, 6);
    this.#buffer = new BurstBuffer(shape, ["aFrom", "aTo", "aLook"], CAPACITY);
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        uTime: this.#time,
        uSun: { value: sun },
        uBone: { value: BONE },
      },
      fog: true,
    });
    this.object = new THREE.Mesh(this.#buffer.geometry, material);
    this.object.frustumCulled = false;
  }

  /** Its tip goes from one place to the other. Whoever is hit takes it along. */
  add(
    from: Point,
    to: Point,
    { long, thick }: { long: number; thick: number },
    speed: number,
    hit: boolean,
    delay: number,
  ): void {
    this.#buffer.add(
      [...from, this.#time.value + delay],
      [...to, speed],
      [hit ? 0 : STAYS_SECONDS + 2 * Math.random(), long, thick, 0],
    );
  }

  advance(seconds: number): void {
    this.#time.value += seconds;
  }

  clear(): void {
    this.#buffer.clear();
  }
}
