/** The ground's material: one shader that mixes earth, grass, rock and masonry. */

import * as THREE from "three";
import { hash, layeredNoise, noise } from "../terrain/noise.ts";
import { type OpenRooms, ROOM_FUNCTIONS } from "./open-rooms.ts";
import { RANGE_FUNCTIONS, type RangeField } from "./range-field.ts";
import { FIELD_FUNCTIONS, type SmokeField } from "./smoke/field.ts";

/** Smoke ends here for the simulation as well, however it rolls. */
const SMOKE_EDGE = /* glsl */ `
${FIELD_FUNCTIONS}
void paintSmokeEdge(inout vec3 ground) {
  float inside = smokeAt(vGround.xz).x, pixel = max(fwidth(inside), 1e-4);
  float line = 1.0 - smoothstep(0.05, 0.05 + 1.5 * pixel, abs(inside));
  ground = mix(ground, vec3(0.99, 0.97, 0.92), 0.92 * line);
}`;

/** Pixels along a side of the detail texture. */
const SIZE = 512;
const CRACK_CELLS = 9;

/**
 * A repeating texture the shader reads at several sizes. Red is tone, green is
 * cracks in dry mud, blue and alpha are the slope of the tone in each direction.
 */
export function detailTexture(): THREE.Texture {
  const tone = new Float32Array(SIZE * SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const pebble = Math.max(0, noise(x / 4, y / 4, 128) - 0.84);
      tone[y * SIZE + x] = layeredNoise(x / 32, y / 32, 5, 16) * 1.05 + pebble;
    }
  }
  const at = (x: number, y: number) => tone[(y % SIZE) * SIZE + (x % SIZE)] ?? 0;
  const pixels = new Uint8Array(SIZE * SIZE * 4);
  const byte = (v: number) => Math.min(1, Math.max(0, v)) * 255;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      pixels[i] = byte(at(x, y));
      pixels[i + 1] = byte(crackAt((x / SIZE) * CRACK_CELLS, (y / SIZE) * CRACK_CELLS));
      pixels[i + 2] = byte(0.5 + (at(x + 1, y) - at(x + SIZE - 1, y)) * 2);
      pixels[i + 3] = byte(0.5 + (at(x, y + 1) - at(x, y + SIZE - 1)) * 2);
    }
  }
  const texture = new THREE.DataTexture(pixels, SIZE, SIZE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/** 1 on the borders between scattered cells, 0 inside them. */
function crackAt(x: number, y: number): number {
  let [nearest, second] = [9, 9];
  const wobble = 0.16 * (noise(x * 5, y * 5, CRACK_CELLS * 5) - 0.5);
  for (let cy = Math.floor(y) - 1; cy <= Math.floor(y) + 1; cy++) {
    for (let cx = Math.floor(x) - 1; cx <= Math.floor(x) + 1; cx++) {
      const [wx, wy] = [(cx + CRACK_CELLS) % CRACK_CELLS, (cy + CRACK_CELLS) % CRACK_CELLS];
      const distance = Math.hypot(cx + hash(wx, wy) - x, cy + hash(wy + 40, wx) - y);
      if (distance < nearest) [nearest, second] = [distance, nearest];
      else if (distance < second) second = distance;
    }
  }
  return 1 - (second - nearest + wobble) / 0.09;
}

const COLOURS = {
  dryEarth: 0xa08d72,
  darkEarth: 0x7a6b56,
  dugEarth: 0x665443,
  grass: 0x857a4e,
  rock: 0x877b6c,
  masonry: 0x958d80,
} as const;

export function soilMaterial(
  detail: THREE.Texture,
  ranges: RangeField,
  smoke: SmokeField,
  rooms: OpenRooms,
): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.97, metalness: 0 });
  const uniforms: Record<string, THREE.IUniform> = {
    detail: { value: detail },
    ...ranges.uniforms,
    ...smoke.uniforms,
    ...rooms.uniforms,
  };
  for (const [name, hex] of Object.entries(COLOURS)) {
    uniforms[name] = { value: new THREE.Color(hex) };
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 soil; attribute vec4 cover;
        varying vec4 vSoil; varying vec2 vCover; varying vec3 vGround; varying vec3 vUp;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vSoil = soil; vCover = cover.xy; vGround = position; vUp = normal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec4 vSoil; varying vec2 vCover; varying vec3 vGround; varying vec3 vUp;
        uniform sampler2D detail;
        uniform vec3 dryEarth, darkEarth, dugEarth, grass, rock, masonry;
        // Flat ground is textured from above. Steep faces would smear, so they
        // are textured from the side. Returns the tone and tilts the surface.
        float layer(float metres, float strength, inout vec3 tilt) {
          float isFlat = smoothstep(0.45, 0.75, vUp.y);
          vec4 above = texture2D(detail, vGround.xz / metres);
          vec4 beside = texture2D(detail, vec2(vGround.x + vGround.z, vGround.y * 1.7) / metres);
          vec3 slope = mix(beside.bab, vec3(above.b, 0.5, above.a), isFlat) - 0.5;
          tilt -= slope * strength;
          return mix(beside.r, above.r, isFlat);
        }
        vec3 groundTilt = vec3(0.0);
        ${RANGE_FUNCTIONS}
        ${SMOKE_EDGE}
        ${ROOM_FUNCTIONS}`,
      )
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
        // Last, so that neither the light nor the haze changes it.
        if (rangesShown.x + rangesShown.y > 0.0) paintRanges(gl_FragColor.rgb);
        if (smokeHow.y > 0.0) paintSmokeEdge(gl_FragColor.rgb);`,
      )
      .replace(
        "#include <color_fragment>",
        `if (inOpenRoom(vGround.xz)) discard;
        float rockiness = vSoil.w, built = step(0.5, vCover.y);
        float fine = layer(2.3, 0.7 + 0.6 * rockiness, groundTilt);
        float middle = layer(7.0, 0.9 + 1.6 * rockiness, groundTilt);
        float broad = texture2D(detail, vGround.xz / 31.0 + 0.37).r;
        vec3 ground = mix(dryEarth, darkEarth, smoothstep(0.34, 0.62, broad * 0.75 + middle * 0.25));
        // Cracks open where the ground is bare, dry and undisturbed.
        float bare = (1.0 - vSoil.x) * (1.0 - vSoil.y) * (1.0 - rockiness) * (1.0 - vCover.x) * (1.0 - built);
        float cracks = texture2D(detail, vGround.xz / 8.5).g * bare * smoothstep(0.52, 0.36, broad);
        ground *= 1.0 - 0.6 * cracks;
        ground = mix(ground, grass, vCover.x * smoothstep(0.3, 0.6, middle) * 0.75);
        float strata = texture2D(detail, vec2(vGround.y * 0.21 + middle * 0.12, 0.3)).r;
        ground = mix(ground, rock * (0.45 + 0.7 * strata + 0.4 * broad), rockiness);
        ground = mix(ground, dugEarth, clamp(vSoil.x * (0.65 + middle * 0.7), 0.0, 1.0));
        ground = mix(ground, dugEarth * 0.42, clamp(vSoil.y * (0.35 + middle), 0.0, 0.85));
        ground = mix(ground, masonry * (0.8 + 0.3 * broad), built);
        ground *= 0.62 + 0.5 * middle + 0.32 * fine;
        ground *= 1.0 - 0.55 * vSoil.z;
        diffuseColor.rgb = ground;`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        normal = normalize(mat3(viewMatrix) * normalize(vUp + groundTilt));`,
      );
  };
  return material;
}
