/** How soldiers and vehicles are painted, and how bones bend them. */

import * as THREE from "three";
import { NUMBERS_PER_BONE } from "./joints.ts";

export interface Paint {
  /** Team paint covers upper surfaces above this height, in metres... */
  paintFrom: number;
  /** ...and within this distance of the middle, so vehicles get a stripe. */
  paintWidth: number;
  /** What is further back than this stays unpainted: planks, or shells. */
  paintBack?: number;
  /** Evens out how light or dark the generated textures came out. */
  brightness: number;
  /** Multiplies the colours of the texture, to dress somebody else in them. */
  wash?: number;
  /** Something dark at the front, that shows which way it faces. */
  snout?: Snout;
  /** Fields on top of a machine that are painted in the colour of its side. */
  plates?: readonly Plate[];
}

/** In metres, in the model. It is on both sides, unless it begins in the middle. */
export interface Plate {
  across: readonly [from: number, to: number];
  /** Behind the middle, and negative ahead of it. */
  along: readonly [from: number, to: number];
  /** What is lower is not painted, and neither is what is higher. */
  above: number;
  below?: number;
  /** Whether its sides are painted as well, and not only what faces up. */
  sides?: true;
}

/** In metres, in the model. */
interface Snout {
  /** What is lower keeps its colour. */
  above: number;
  /** Ahead of the middle, where it begins and where it is darkest. */
  from: number;
  to: number;
}

export type Shader = THREE.WebGLProgramParametersWithUniforms;

/** Every graphics card takes textures of this width. */
const WIDEST = 2048;
/** Three rows of a matrix for each bone. */
const TEXELS_PER_BONE = NUMBERS_PER_BONE / 4;

/** The bones of many copies, one after the other, in a texture for the shaders. */
export class Skeletons {
  readonly texture: THREE.DataTexture;
  readonly numbers: Float32Array;
  /** Bones of one copy, and copies in one row of the texture. */
  readonly bones: number;
  readonly perRow: number;

  constructor(copies: number, bones: number) {
    this.bones = bones;
    // More rows than needed cost nothing, as only those in use are sent.
    this.perRow = Math.min(32, Math.floor(WIDEST / (bones * TEXELS_PER_BONE)));
    const [width, height] = [
      this.perRow * bones * TEXELS_PER_BONE,
      Math.ceil(copies / this.perRow),
    ];
    this.numbers = new Float32Array(4 * width * height);
    this.texture = new THREE.DataTexture(
      this.numbers,
      width,
      height,
      THREE.RGBAFormat,
      THREE.FloatType,
    );
  }

  /** Where the numbers of a copy begin. */
  at(copy: number): number {
    return copy * this.bones * NUMBERS_PER_BONE;
  }

  /** Sends the bones of the first few copies to the graphics card. */
  upload(copies: number): void {
    if (copies === 0) return;
    const [row, end] = [this.at(this.perRow), this.at(copies)];
    // Three.js can only send parts of one row at a time.
    for (let start = 0; start < end; start += row) {
      this.texture.addUpdateRange(start, Math.min(row, end - start));
    }
    this.texture.needsUpdate = true;
  }
}

/**
 * The model's own texture, with team paint on upper surfaces. If it is `tinted`,
 * some points have a colour of their own instead.
 */
export function unitMaterial(
  map: THREE.Texture | null,
  { paintFrom, paintWidth, paintBack = 9, brightness, wash = 0xffffff, snout, plates }: Paint,
  skeletons: Skeletons,
  tinted = false,
): THREE.Material {
  const colour = { map, color: wash };
  const material = new THREE.MeshStandardMaterial({ ...colour, roughness: 0.9, metalness: 0 });
  if (plates) {
    // Where the parts of a machine meet, one may see into it, and not through it.
    material.side = THREE.DoubleSide;
    material.shadowSide = THREE.BackSide;
  }
  material.onBeforeCompile = (shader) => {
    bendByBones(shader, skeletons, true);
    if (snout) darken(shader, snout);
    if (tinted) tint(shader, brightness);
    if (plates) carryPlaces(shader);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float shown;\nvarying float vPaint;\nvarying float vShown;",
      )
      .replace(
        "#include <project_vertex>",
        // By the shape of the model at rest, so that it stays where it was put.
        `#include <project_vertex>
        vShown = shown;
        vPaint = smoothstep(0.25, 0.6, normal.y) * step(${paintFrom.toFixed(2)}, position.y)
          * step(abs(position.x), ${paintWidth.toFixed(2)}) * step(position.z, ${paintBack.toFixed(2)});`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vPaint;\nvarying float vShown;",
      )
      .replace(
        "#include <color_fragment>",
        // Whoever comes into sight or goes out of it does so in grains.
        `float grain = fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584))));
        if (vShown < 0.99 && vShown <= grain) discard;
        float worn = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
        // Paint that has worn through where the texture is dark or rusty.
        vec3 paint = vColor.rgb * (0.35 + worn * 3.2);
        // Wrecks are given a colour close to black, and soot is everywhere.
        float soot = 1.0 - smoothstep(0.02, 0.05, vColor.r + vColor.g + vColor.b);
        float covered = max(0.06 + 0.76 * vPaint, 0.85 * soot);
        ${tinted ? "if (vTint.w > 0.5) covered = max(vTint.w > 1.5 ? 0.9 : 0.04, 0.85 * soot);" : ""}
        ${plates ? painted(plates) : ""}
        diffuseColor.rgb = mix(diffuseColor.rgb * ${brightness.toFixed(2)}, paint, covered);`,
      );
  };
  // Three.js would otherwise share one program between different looks.
  const numbers = [paintFrom, paintWidth, paintBack, brightness, snout, tinted, plates];
  const look = `unit ${JSON.stringify(numbers)}`;
  material.customProgramCacheKey = () => look;
  return material;
}

/** Tells the pixels where they are on the model at rest, and how much they face up. */
function carryPlaces(shader: Shader): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec4 vPlace;")
    .replace(
      "#include <project_vertex>",
      "#include <project_vertex>\nvPlace = vec4(position, normal.y);",
    );
  shader.fragmentShader = shader.fragmentShader.replace(
    "#include <common>",
    "#include <common>\nvarying vec4 vPlace;",
  );
}

/** Pixel by pixel, as the triangles of a machine are too large for straight edges. */
function painted(plates: readonly Plate[]): string {
  const within = (at: string, [from, to]: Plate["along"]) =>
    `step(${from.toFixed(2)}, ${at}) * step(${at}, ${to.toFixed(2)})`;
  const all = plates.map(
    ({ across, along, above, below = 9, sides }) =>
      `plate = max(plate, ${within("vPlace.y", [above, below])}
        * ${within("abs(vPlace.x)", across)} * ${within("vPlace.z", along)}
        * ${sides ? "1.0" : "smoothstep(0.25, 0.6, vPlace.w)"});`,
  );
  return `float plate = 0.0;
    ${all.join("\n")}
    plate *= 1.0 - soot;
    // The yellow beneath is much brighter than the steel of others.
    paint = mix(paint, vColor.rgb * (0.3 + worn * 1.2), plate);
    covered = max(covered, 0.86 * plate);`;
}

/** In `w` is what kind of point it is, as in `unit-blocks.ts`. */
function tint(shader: Shader, brightness: number): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nattribute vec4 tint;\nvarying vec4 vTint;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvTint = tint;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying vec4 vTint;")
    .replace(
      "#include <color_fragment>",
      // It is exactly this bright, unlike a texture.
      `if (vTint.w > 0.5) diffuseColor.rgb = vTint.rgb / ${brightness.toFixed(2)};
      #include <color_fragment>`,
    );
}

/** Works on the colour of the texture, before the paint goes on. */
function darken(shader: Shader, { above, from, to }: Snout): void {
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", "#include <common>\nvarying vec2 vFront;")
    .replace("#include <project_vertex>", "#include <project_vertex>\nvFront = position.yz;");
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nvarying vec2 vFront;")
    .replace(
      "#include <color_fragment>",
      `float dark = smoothstep(${from.toFixed(2)}, ${to.toFixed(2)}, -vFront.y)
        * step(${above.toFixed(2)}, vFront.x);
      diffuseColor.rgb *= mix(vec3(1.0), vec3(0.2, 0.12, 0.08), dark);
      #include <color_fragment>`,
    );
}

/** Shadows are drawn by a shader of their own, which has to bend the same way. */
export function shadowMaterial(skeletons: Skeletons): THREE.Material {
  const material = new THREE.MeshDepthMaterial();
  material.onBeforeCompile = (shader) => {
    bendByBones(shader, skeletons, false);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float shown;")
      .replace(
        "#include <project_vertex>",
        // A shadow is there or not.
        "#include <project_vertex>\nif (shown < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);",
      );
  };
  material.customProgramCacheKey = () => "shadow of bones";
  return material;
}

/** The shader for shadows has no normals, so it is not `lit`. */
export function bendByBones(shader: Shader, skeletons: Skeletons, lit: boolean): void {
  shader.uniforms.bones = { value: skeletons.texture };
  // Not written into the shader, so that the shadows of all models share one program.
  shader.uniforms.boneLayout = { value: new THREE.Vector2(skeletons.bones, skeletons.perRow) };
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
      uniform vec2 boneLayout;
      mat4 boneAt(float bone) {
        int each = int(boneLayout.x) * 3;
        int row = int(boneLayout.y);
        ivec2 at = ivec2((gl_InstanceID % row) * each + int(bone + 0.5) * 3, gl_InstanceID / row);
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
