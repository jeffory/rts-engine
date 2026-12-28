/** How the buildings of the swarm are painted. Bones move their parts, as in units. */

import * as THREE from "three";
import { NUMBERS_PER_BONE } from "./joints.ts";
import { bendByBones, type Skeletons } from "./unit-material.ts";

/**
 * The model's own texture, with the colour of its owner where `tint` says so.
 * After the bones of each copy come numbers for how light each of them is.
 */
export function broodMaterial(
  map: THREE.Texture | null,
  skeletons: Skeletons,
  bones: number,
): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.86, metalness: 0 });
  // One sees into broken ribs and open pods.
  material.side = THREE.DoubleSide;
  material.shadowSide = THREE.BackSide;
  material.onBeforeCompile = (shader) => {
    bendByBones(shader, skeletons, true);
    shader.uniforms.lightFrom = { value: bones * NUMBERS_PER_BONE };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec3 tint;
        uniform int lightFrom;
        varying vec4 vTint; varying float vInside;`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        int number = lightFrom + int(boneIds.x + 0.5), row = int(boneLayout.y);
        ivec2 place = ivec2((gl_InstanceID % row) * int(boneLayout.x) * 3 + number / 4,
          gl_InstanceID / row);
        vTint = vec4(tint, texelFetch(bones, place, 0)[number % 4]);
        // The teeth of a bed are so thin that one sees their backs.
        vInside = boneIds.x < 0.5 ? 0.45 : 0.0;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 vTint; varying float vInside;")
      .replace(
        "#include <color_fragment>",
        `float worn = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
        // As if it had grown that way: it fades out, and cracks and dirt stay as they are.
        vec3 paint = vColor.rgb * (0.12 + 1.5 * worn);
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.8, 0.93, 1.1), vTint.z);
        diffuseColor.rgb = mix(diffuseColor.rgb, paint, 0.88 * vTint.x);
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
  material.customProgramCacheKey = () => "brood";
  return material;
}

export function broodShadow(skeletons: Skeletons): THREE.Material {
  const material = new THREE.MeshDepthMaterial();
  material.onBeforeCompile = (shader) => bendByBones(shader, skeletons, false);
  material.customProgramCacheKey = () => "shadow of brood";
  return material;
}
