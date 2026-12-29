/**
 * The machines of the mining guild. Their models come with a mesh for each
 * thing that moves, by name.
 */

import type * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Carriers, type Spot } from "../joints.ts";
import type { Rig } from "./rig.ts";

const HAULER_WHEELS = [-1.67, 0.86, 2.42].flatMap((z, i) =>
  [-1.02, 1.02].map((x) => ({ middle: [x, 0.6, z] as Spot, radius: 0.6, steers: i === 0 })),
);

/** Measured on the models, in their own coordinates: metres, facing -z. */
export const MACHINES = {
  roadheader: {
    ring: [-1.08, 2.14, 0.08],
    muzzle: [-1.08, 2.68, -1.7],
    kick: 0.25,
    wheels: [],
    arm: { joint: [0, 1.75, -1], drum: [0, 2.38, -4.08], raised: 0.2 },
    tracks: { half: 1.2, high: 0.4, front: -2.47, rear: 1.93, radius: 0.35, around: 4 },
  },
  hauler: {
    ring: [-0.02, 2.4, 0],
    muzzle: [-0.02, 2.93, -1.65],
    kick: 0.14,
    wheels: HAULER_WHEELS,
  },
  charge_thrower: {
    ring: [0, 1, 0],
    muzzle: [-0.26, 2.44, -0.99],
    kick: 0.3,
    wheels: [],
    tracks: { half: 0.875, high: 0.272, front: -0.564, rear: 0.941, radius: 0.239, around: 4 },
    mount: { joint: [-0.26, 1.08, 0], along: [0, 0.809, -0.588], packed: 0.42 },
    legs: [0.55, -0.55].map((x) => ({ joint: [x, 0.8, -0.25] as Spot, packed: 0.55 })),
  },
} satisfies Record<string, Rig>;

/** Makes one surface of all meshes of a machine, each with the bone that it is named after. */
export function joined(
  boneOf: (name: string) => number | undefined,
  parts: ReadonlyMap<string, THREE.BufferGeometry>,
): THREE.BufferGeometry {
  const shapes = [...parts].map(([name, shape]) => {
    const { count } = shape.getAttribute("position");
    const bone = boneOf(name);
    if (bone === undefined) throw new Error(`nothing of a machine is called ${name}`);
    const carriers = new Carriers(count);
    for (let i = 0; i < count; i++) {
      carriers.add(bone, 1);
      carriers.finish(i);
    }
    carriers.attach(shape);
    return shape;
  });
  return mergeGeometries(shapes);
}
