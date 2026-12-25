/** How soldiers and vehicles are painted, and how bones bend them. */

import * as THREE from "three";
import { BONES } from "./soldier/rig.ts";

export interface Paint {
  /** Team paint covers upper surfaces above this height, in metres... */
  paintFrom: number;
  /** ...and within this distance of the middle, so vehicles get a stripe. */
  paintWidth: number;
  /** Evens out how light or dark the generated textures came out. */
  brightness: number;
}

/** Copies whose bones share a row of the texture. More rows than needed cost nothing. */
const PER_ROW = 32;
/** Three rows of a matrix for each bone. */
const TEXELS = BONES * 3;

type Shader = THREE.WebGLProgramParametersWithUniforms;

/** Holds the bones of so many copies, one after the other. */
export function boneTexture(copies: number): THREE.DataTexture {
  const [width, height] = [PER_ROW * TEXELS, Math.ceil(copies / PER_ROW)];
  const numbers = new Float32Array(4 * width * height);
  return new THREE.DataTexture(numbers, width, height, THREE.RGBAFormat, THREE.FloatType);
}

/** Sends the bones of the first few copies to the graphics card. */
export function uploadBones(texture: THREE.DataTexture, copies: number): void {
  if (copies === 0) return;
  const row = 4 * PER_ROW * TEXELS;
  // Three.js can only send parts of one row at a time.
  for (let start = 0; start < copies * TEXELS * 4; start += row) {
    texture.addUpdateRange(start, Math.min(row, copies * TEXELS * 4 - start));
  }
  texture.needsUpdate = true;
}

/** The model's own texture, with team paint on upper surfaces. */
export function unitMaterial(
  map: THREE.Texture | null,
  { paintFrom, paintWidth, brightness }: Paint,
  bones?: THREE.Texture,
): THREE.Material {
  const material = new THREE.MeshStandardMaterial({ map, roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    if (bones) bendByBones(shader, bones, true);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vPaint;")
      .replace(
        "#include <project_vertex>",
        // By the shape of the model at rest, so that it stays where it was put.
        `#include <project_vertex>
        vPaint = smoothstep(0.25, 0.6, normal.y) * step(${paintFrom.toFixed(2)}, position.y)
          * step(abs(position.x), ${paintWidth.toFixed(2)});`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vPaint;")
      .replace(
        "#include <color_fragment>",
        `float worn = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
        // Paint that has worn through where the texture is dark or rusty.
        vec3 paint = vColor.rgb * (0.35 + worn * 3.2);
        diffuseColor.rgb = mix(diffuseColor.rgb * ${brightness.toFixed(2)}, paint, 0.06 + 0.76 * vPaint);`,
      );
  };
  // Three.js would otherwise share one program between different looks.
  const look = `unit ${paintFrom} ${paintWidth} ${brightness} ${bones !== undefined}`;
  material.customProgramCacheKey = () => look;
  return material;
}

/** Shadows are drawn by a shader of their own, which has to bend the same way. */
export function shadowMaterial(bones: THREE.Texture): THREE.Material {
  const material = new THREE.MeshDepthMaterial();
  material.onBeforeCompile = (shader) => bendByBones(shader, bones, false);
  material.customProgramCacheKey = () => "shadow of bones";
  return material;
}

/** The shader for shadows has no normals, so it is not `lit`. */
function bendByBones(shader: Shader, bones: THREE.Texture, lit: boolean): void {
  shader.uniforms.bones = { value: bones };
  const skin = `
    mat4 skin = boneShares.x * boneAt(boneIds.x) + boneShares.y * boneAt(boneIds.y)
      + boneShares.z * boneAt(boneIds.z) + boneShares.w * boneAt(boneIds.w);`;
  shader.vertexShader = shader.vertexShader
    .replace(
      "#include <common>",
      `#include <common>
      attribute vec4 boneIds;
      attribute vec4 boneShares;
      uniform highp sampler2D bones;
      mat4 boneAt(float bone) {
        ivec2 at = ivec2((gl_InstanceID % ${PER_ROW}) * ${TEXELS} + int(bone + 0.5) * 3,
          gl_InstanceID / ${PER_ROW});
        return transpose(mat4(texelFetch(bones, at, 0), texelFetch(bones, at + ivec2(1, 0), 0),
          texelFetch(bones, at + ivec2(2, 0), 0), vec4(0.0, 0.0, 0.0, 1.0)));
      }`,
    )
    .replace(
      "#include <beginnormal_vertex>",
      lit
        ? `#include <beginnormal_vertex>
          ${skin}
          objectNormal = mat3(skin) * objectNormal;`
        : "#include <beginnormal_vertex>",
    )
    .replace(
      "#include <begin_vertex>",
      `${lit ? "" : skin}
      vec3 transformed = (skin * vec4(position, 1.0)).xyz;`,
    );
}
