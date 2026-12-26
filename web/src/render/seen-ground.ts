/**
 * Shows which ground the player sees. The sun falls only there. The rest lies in
 * cool shade behind a thin line. It goes into the shaders of everything that
 * stays where it is, so that trenches, stones and grass look the same as the
 * ground they are on.
 */

import * as THREE from "three";

/** How long it takes until most of a change is on the screen. */
const COMES_SECONDS = 0.16;
const GOES_SECONDS = 0.45;
/** At least this much of 255 in a second, so that the last bit does not take long. */
const LEAST = 400;
/** Numbers for each cell: how well it is seen, and the ground around it. */
const VALUES = 2;

const FUNCTIONS = /* glsl */ `
varying vec3 vSeenAt;
uniform sampler2D seenMap, seenClouds;
/** The size of the map, the seconds for the wind, and whether there is any fog. */
uniform vec3 seenHow;
/** 1 where somebody sees it. The second is the same from further away. */
vec2 seenNow = vec2(1.0);

/** Smooth between the cells, from four looks at the texture. */
vec2 seenSmooth(vec2 at) {
  vec2 p = at - 0.5, i = floor(p), f = p - i, g = 1.0 - f;
  vec2 a = g * g * g / 6.0, d = f * f * f / 6.0;
  vec2 b = (4.0 - 3.0 * f * f * (2.0 - f)) / 6.0, c = 1.0 - a - b - d;
  vec2 s = a + b, t = c + d;
  vec2 low = (i - 0.5 + b / s) / seenHow.x, high = (i + 1.5 + d / t) / seenHow.x;
  return s.y * (s.x * textureLod(seenMap, low, 0.0).rg
      + t.x * textureLod(seenMap, vec2(high.x, low.y), 0.0).rg)
    + t.y * (s.x * textureLod(seenMap, vec2(low.x, high.y), 0.0).rg
      + t.x * textureLod(seenMap, high, 0.0).rg);
}

/** Before the light of the sun is added to the rest. */
void seenShade(inout vec3 sun, inout vec3 shine, inout vec3 sky) {
  float hidden = 1.0 - smoothstep(0.3, 0.72, seenNow.x);
  if (hidden == 0.0) return;
  // Clouds are not equally thick everywhere, and they move. A coarser picture
  // of the texture leaves its pebbles out.
  vec2 at = (vSeenAt.xz - seenHow.y * vec2(1.5, 0.8)) / 300.0;
  float cloud = smoothstep(0.32, 0.74, textureLod(seenClouds, at, 3.0).r);
  sun *= mix(vec3(1.0), mix(vec3(0.16, 0.21, 0.3), vec3(0.085, 0.12, 0.185), cloud), hidden);
  shine *= 1.0 - hidden;
  // Darkest right behind the edge, so that it is one without colour too.
  float near = smoothstep(0.04, 0.42, seenNow.y);
  sky *= mix(vec3(1.0), vec3(0.66, 0.9, 1.34) * (1.0 - 0.32 * near), hidden);
}

/** Over the finished picture. */
void seenPaint(inout vec3 colour) {
  float hidden = 1.0 - smoothstep(0.25, 0.75, seenNow.x);
  float grey = dot(colour, vec3(0.3, 0.6, 0.1));
  colour = mix(colour, grey * vec3(0.86, 0.985, 1.14), 0.5 * hidden);
  #ifdef SEEN_LINE
    float off = abs(seenNow.x - 0.5) / max(fwidth(seenNow.x), 1e-5);
    float line = 1.0 - smoothstep(0.2, 1.5, off);
    colour = mix(colour, vec3(0.965, 0.945, 0.886), 0.6 * seenHow.z * line);
  #endif
}`;

export class SeenGround {
  /** Metres along a side of the map. */
  size = 0;
  /** From 0 to 255, as it is on the screen now. Two numbers for each cell. */
  shown = new Uint8Array(0);
  /** Goes up whenever that changes. */
  version = 0;
  /** Whether there is anything that is not seen. */
  foggy = false;

  readonly #uniforms: { [name: string]: THREE.IUniform };
  readonly #how = new THREE.Vector3(1, 0, 0);
  #texture = new THREE.DataTexture();
  /** What it is on its way to, and exactly how far it is. */
  #goal = new Uint8Array(0);
  #exact = new Float32Array(0);
  #settled = true;

  /** Clouds come from the red of a texture that repeats. */
  constructor(clouds: THREE.Texture) {
    this.#uniforms = {
      seenMap: { value: this.#texture },
      seenClouds: { value: clouds },
      seenHow: { value: this.#how },
    };
  }

  /** Whether what is on the screen is as new as it can be. */
  get settled(): boolean {
    return this.#settled;
  }

  /** Has to be called before the material is used for the first time. */
  cover(material: THREE.Material, { fades = false } = {}): void {
    const before = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `seen ${fades} ${key}`;
    material.onBeforeCompile = (shader, renderer) => {
      before.call(material, shader, renderer);
      Object.assign(shader.uniforms, this.#uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vSeenAt;")
        .replace(
          "#include <fog_vertex>",
          `#include <fog_vertex>
          vec4 seenHere = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            seenHere = instanceMatrix * seenHere;
          #endif
          vSeenAt = (modelMatrix * seenHere).xyz;`,
        );
      // Whoever is about to vanish stays in the light meanwhile.
      const lit = fades ? "seenHow.z > 0.0 && vShown > 0.99" : "seenHow.z > 0.0";
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "void main() {",
          `${fades ? "" : "#define SEEN_LINE"}
          ${FUNCTIONS}
          void main() {
          if (${lit}) seenNow = seenSmooth(vSeenAt.xz);`,
        )
        .replace(
          "#include <lights_fragment_end>",
          `#include <lights_fragment_end>
          seenShade(reflectedLight.directDiffuse, reflectedLight.directSpecular,
            reflectedLight.indirectDiffuse);`,
        )
        .replace(
          "#include <premultiplied_alpha_fragment>",
          "#include <premultiplied_alpha_fragment>\nseenPaint(gl_FragColor.rgb);",
        );
    };
  }

  /** Takes what is seen now, two numbers for each cell. At once for a new battle. */
  take(picture: Uint8Array, foggy: boolean, atOnce: boolean): void {
    this.foggy = foggy;
    const size = Math.sqrt(picture.length / VALUES);
    if (size !== this.size) this.#resize(size);
    this.#goal.set(picture);
    this.#settled = false;
    if (atOnce) this.#ease(1, 1);
  }

  /**
   * Ground comes into sight quickly and leaves it slowly. `seconds` are real
   * ones, and `elapsed` those of the battle, for the clouds.
   */
  advance(seconds: number, elapsed: number): void {
    this.#how.y = (this.#how.y + elapsed) % 3600;
    if (this.#settled) return;
    const share = (most: number) => 1 - Math.exp(-seconds / most);
    this.#ease(share(COMES_SECONDS), share(GOES_SECONDS), LEAST * seconds);
  }

  /** Shows the newest at once. For tests. */
  finish(): void {
    this.#ease(1, 1);
  }

  /** How well a place is seen, from 0 to 1, as it is on the screen. The edge is at a half. */
  at(x: number, z: number): number {
    const cell = (v: number) => Math.min(this.size - 1, Math.max(0, Math.floor(v)));
    return (this.shown[VALUES * (cell(z) * this.size + cell(x))] ?? 0) / 255;
  }

  #ease(up: number, down: number, least = 1): void {
    const [goal, exact, shown] = [this.#goal, this.#exact, this.shown];
    let changed = false;
    for (let i = 0; i < goal.length; i++) {
      const to = goal[i] as number;
      const from = exact[i] as number;
      if (from === to) continue;
      const off = to - from;
      const step = Math.max(least, Math.abs(off) * (off > 0 ? up : down));
      const next = Math.abs(off) <= Math.max(1, step) ? to : from + Math.sign(off) * step;
      exact[i] = next;
      shown[i] = next;
      changed = true;
    }
    this.#settled = !changed;
    // Without fog there is nothing to paint once everything is in the light.
    this.#how.z = this.foggy || changed ? 1 : 0;
    if (!changed) return;
    this.version++;
    this.#texture.needsUpdate = true;
  }

  #resize(size: number): void {
    this.size = this.#how.x = size;
    this.version++;
    this.#goal = new Uint8Array(VALUES * size * size);
    this.#exact = new Float32Array(this.#goal.length);
    this.shown = new Uint8Array(this.#goal.length);
    this.#texture.dispose();
    this.#texture = new THREE.DataTexture(
      this.shown,
      size,
      size,
      THREE.RGFormat,
      THREE.UnsignedByteType,
    );
    this.#texture.magFilter = this.#texture.minFilter = THREE.LinearFilter;
    this.#texture.unpackAlignment = 1;
    this.#texture.needsUpdate = true;
    (this.#uniforms.seenMap as THREE.IUniform).value = this.#texture;
  }
}
