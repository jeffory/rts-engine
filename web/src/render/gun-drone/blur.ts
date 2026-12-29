/** What is seen of the blades of a gun drone while they turn: two faint streaks on a disc. */

import * as THREE from "three";
import { Carriers } from "../joints.ts";
import { bendByBones, type Skeletons } from "../unit-material.ts";
import { BLADE, BLUR } from "./rig.ts";

const SIDES = 28;
const COLOUR = 0x1d1b19;
/** Where the sun catches a blade. */
const GLINT = "vec3(0.55, 0.5, 0.42)";
/** How much of what is behind it a disc hides, in most places and right behind a blade. */
const [LEAST, MOST] = [0.2, 0.72];

function disc(): THREE.BufferGeometry {
  const shape = new THREE.RingGeometry(BLADE.root, BLADE.long, SIDES, 1)
    .rotateX(-Math.PI / 2)
    .translate(0, BLADE.high, 0);
  const { count } = shape.getAttribute("position");
  const carriers = new Carriers(count);
  for (let i = 0; i < count; i++) {
    carriers.add(BLUR, 1);
    carriers.finish(i);
  }
  carriers.attach(shape);
  return shape;
}

/** For all copies of `body` at once, which it follows by the same bones. */
export function blurOf(body: THREE.InstancedMesh, skeletons: Skeletons): THREE.InstancedMesh {
  const material = new THREE.MeshBasicMaterial({
    color: COLOUR,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  material.onBeforeCompile = (shader) => {
    bendByBones(shader, skeletons, false);
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float shown;\nvarying float vShown;\nvarying vec2 vBlade;",
      )
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\nvShown = shown;\nvBlade = position.xz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nvarying float vShown;\nvarying vec2 vBlade;",
      )
      .replace(
        "#include <color_fragment>",
        // From one blade back to the other, which is half a turn. They turn to the right.
        `float behind = fract(-atan(vBlade.y, vBlade.x) / PI);
        float streak = smoothstep(0.0, 0.03, behind) * pow(1.0 - behind, 2.0);
        float tip = length(vBlade) / ${BLADE.long.toFixed(3)};
        float glint = smoothstep(0.93, 0.99, behind) * smoothstep(0.25, 0.7, tip);
        diffuseColor.rgb = mix(diffuseColor.rgb, ${GLINT}, glint);
        diffuseColor.a = vShown * max(0.45 * glint, mix(${LEAST.toFixed(2)}, ${MOST.toFixed(2)}, streak));`,
      );
  };
  material.customProgramCacheKey = () => "blur of blades";
  const mesh = new THREE.InstancedMesh(disc(), material, body.instanceMatrix.count);
  mesh.instanceMatrix = body.instanceMatrix;
  mesh.geometry.setAttribute("shown", body.geometry.getAttribute("shown"));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.count = 0;
  return mesh;
}
