/** Simple shapes on a creature, for a kind that has no model of its own yet. */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Spot } from "../joints.ts";
import { ARM, HOOD, RIG } from "./rig.ts";

export interface Block {
  shape: THREE.BufferGeometry;
  /** The bone that it moves with. */
  bone: number;
  /** It has the colour that the creature has here. */
  like: Spot;
}

const [BONE, HIDE]: [Spot, Spot] = [
  [0, 1.95, 0],
  [0.39, 0.915, -0.335],
];

/** A shape with edges, so that light and shade show its planes. */
function edged(shape: THREE.BufferGeometry): THREE.BufferGeometry {
  const planes = shape.toNonIndexed();
  planes.computeVertexNormals();
  return planes.setIndex([...Array(planes.getAttribute("position").count).keys()]);
}

/** Broader than the hood of the model, which it hides, and lower at the front. */
const hood: Block = {
  shape: edged(new THREE.SphereGeometry(1, 8, 3, Math.PI / 8, 2 * Math.PI, 0, 0.55 * Math.PI))
    .scale(1.02, 0.74, 1.12)
    .rotateX(-0.16)
    .translate(0, 1.4, 0),
  bone: HOOD,
  like: BONE,
};

/** On the end of a blade, which it covers. */
function hammer(side: 0 | 1): Block {
  const { x, z } = RIG.arms[side].joints[3];
  const shape = edged(new THREE.CylinderGeometry(0.3, 0.4, 0.75, 6)).translate(x, 0.375, z - 0.15);
  return { shape, bone: ARM[side] + 2, like: HIDE };
}

/** A low, broad hood, and two hammers. */
export const BREAKER: readonly Block[] = [hood, hammer(0), hammer(1)];

/** The creature, which has its joints by now, with some blocks on it. */
export function addBlocks(
  creature: THREE.BufferGeometry,
  blocks: readonly Block[],
): THREE.BufferGeometry {
  const shapes = blocks.map(({ shape, bone, like }) => {
    const points = shape.getAttribute("position").count;
    const colour = colourAt(creature, like);
    const same = (numbers: readonly number[]) =>
      new THREE.BufferAttribute(
        Float32Array.from({ length: points * numbers.length }, (_, i) => {
          return numbers[i % numbers.length] ?? 0;
        }),
        numbers.length,
      );
    const block = shape.clone();
    block.setAttribute("uv", same(colour));
    block.setAttribute("boneIds", same([bone, 0, 0, 0]));
    block.setAttribute("boneShares", same([1, 0, 0, 0]));
    return block;
  });
  return mergeGeometries([creature, ...shapes]);
}

/** Where the point nearest to a place has its colour in the texture. */
function colourAt(creature: THREE.BufferGeometry, [x, y, z]: Spot): [number, number] {
  const [at, uv] = [creature.getAttribute("position"), creature.getAttribute("uv")];
  let [nearest, least] = [0, Infinity];
  for (let i = 0; i < at.count; i++) {
    const far = Math.hypot(at.getX(i) - x, at.getY(i) - y, at.getZ(i) - z);
    if (far < least) [nearest, least] = [i, far];
  }
  return [uv.getX(nearest), uv.getY(nearest)];
}
