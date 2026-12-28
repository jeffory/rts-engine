/** How buildings with parts that move are painted. Bones move them, as in units. */

import * as THREE from "three";
import { NUMBERS_PER_BONE } from "./joints.ts";
import { bendByBones, type Skeletons } from "./unit-material.ts";

/**
 * The model's own texture, with the colour of its owner where `tint` says so.
 * After the bones of each copy come numbers for how light each of them is.
 * `backs` is how light the backs of its surfaces are: those of the first bone,
 * and all others.
 */
const WEAR = `
varying vec4 vTint; varying float vInside; varying vec4 vPlate; varying vec2 vFlat;
float speck(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float grain(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f *= f * (3.0 - 2.0 * f);
  return mix(mix(speck(i), speck(i + vec2(1, 0)), f.x),
             mix(speck(i + vec2(0, 1)), speck(i + vec2(1, 1)), f.x), f.y);
}
// How much paint is left on a plate, and how clean that is.
vec2 wear(float pixel) {
  if (vPlate.z > 50.0) return vec2(1.0);
  // From far away, what is fine would only flicker.
  float fine = 1.0 - smoothstep(0.03, 0.09, pixel);
  vec2 inside = vPlate.zw - abs(vFlat - vPlate.xy);
  float rough = 0.5 * grain(vFlat * 4.0) + 0.5 * mix(0.5, grain(vFlat * 17.0), fine);
  float left = smoothstep(0.0, 0.05, min(inside.x, inside.y) - 0.4 * rough * rough);
  float scratch = grain(vec2(0.8 * vFlat.x + 0.3 * vFlat.y, 24.0 * (vFlat.y - 0.4 * vFlat.x)));
  left *= 1.0 - 0.6 * fine * smoothstep(0.84, 0.95, scratch);
  left *= 1.0 - 0.7 * smoothstep(0.76, 0.82, rough);
  return vec2(left, 0.74 + 0.5 * grain(vFlat * 0.9 + 7.0));
}`;

export function movingMaterial(
  map: THREE.Texture | null,
  skeletons: Skeletons,
  bones: number,
  backs: readonly [first: number, others: number],
): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.86, metalness: 0 });
  // One sees into what is open or broken.
  material.side = THREE.DoubleSide;
  material.shadowSide = THREE.BackSide;
  material.onBeforeCompile = (shader) => {
    bendByBones(shader, skeletons, true);
    shader.uniforms.lightFrom = { value: bones * NUMBERS_PER_BONE };
    shader.uniforms.backs = { value: new THREE.Vector2(...backs) };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec3 tint; attribute vec4 plate;
        uniform int lightFrom;
        uniform vec2 backs;
        varying vec4 vTint; varying float vInside; varying vec4 vPlate; varying vec2 vFlat;`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        int number = lightFrom + int(boneIds.x + 0.5), row = int(boneLayout.y);
        ivec2 place = ivec2((gl_InstanceID % row) * int(boneLayout.x) * 3 + number / 4,
          gl_InstanceID / row);
        vTint = vec4(tint, texelFetch(bones, place, 0)[number % 4]);
        vInside = boneIds.x < 0.5 ? backs.x : backs.y;
        vPlate = plate;
        vFlat = position.xz;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>${WEAR}`)
      .replace(
        "#include <color_fragment>",
        `float worn = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
        // As if it had grown that way: it fades out, and cracks and dirt stay as they are.
        vec2 worked = wear(length(fwidth(vFlat)));
        vec3 paint = vColor.rgb * (0.12 + 1.5 * worn) * worked.y;
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.8, 0.93, 1.1), vTint.z);
        diffuseColor.rgb = mix(diffuseColor.rgb, paint, 0.88 * vTint.x * worked.x);
        float dark = gl_FrontFacing ? 1.0 : vInside;
        diffuseColor.rgb *= vTint.y * vTint.w * dark;`,
      )
      .replace(
        "#include <aomap_fragment>",
        // A hole does not shine either.
        `#include <aomap_fragment>
        float shines = min(1.0, vTint.y) * dark;
        reflectedLight.directSpecular *= shines;
        reflectedLight.indirectSpecular *= shines;`,
      );
  };
  material.customProgramCacheKey = () => "moving building";
  return material;
}

export function movingShadow(skeletons: Skeletons): THREE.Material {
  const material = new THREE.MeshDepthMaterial();
  material.onBeforeCompile = (shader) => bendByBones(shader, skeletons, false);
  material.customProgramCacheKey = () => "shadow of a moving building";
  return material;
}
