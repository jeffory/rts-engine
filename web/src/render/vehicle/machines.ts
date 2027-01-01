/** Machines whose models come with a mesh for each thing that moves, by name. */

import type * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Carriers, type Spot } from "../joints.ts";
import type { Rig } from "./rig.ts";

const HAULER_WHEELS = [-1.67, 0.86, 2.42].flatMap((z, i) =>
  [-1.02, 1.02].map((x) => ({ middle: [x, 0.6, z] as Spot, radius: 0.6, steers: i === 0 })),
);

const FLAK_WHEELS = [-1.5, 1.14].flatMap((z, i) =>
  [-1.23, 1.23].map((x) => ({ middle: [x, 0.58, z] as Spot, radius: 0.58, steers: i === 0 })),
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
  flak_car: {
    ring: [0, 2.06, 0.1],
    muzzle: [0.58, 3.81, -1.91],
    muzzles: [0.58, -0.58].map((x) => [x, 3.81, -1.91] as Spot),
    kick: 0.16,
    along: [0, 0.574, -0.819],
    dish: [-0.1, 3.1, 0.63],
    wheels: FLAK_WHEELS,
  },
  rod_gun: {
    ring: [0, 1.68, -0.9],
    muzzle: [0, 1.68, -4.62],
    kick: 0.55,
    wheels: [],
    tracks: { half: 1.13, high: 0.449, front: -1.864, rear: 1.848, radius: 0.394, around: 5 },
    // It has no turret. Under way its barrel is held a little higher.
    mount: { joint: [0, 1.68, -0.9], along: [0, 0, -1], packed: -0.09 },
  },
  scrap_thrower: {
    ring: [-0.1, 1.04, -0.49],
    muzzle: [0.21, 3.54, -2.12],
    muzzles: [
      [0.21, 3.54, -2.12],
      [-0.41, 4.03, -1.82],
      [-0.41, 3.54, -2.12],
      [0.21, 4.03, -1.82],
    ],
    kick: 0.3,
    along: [0, 0.515, -0.857],
    wheels: [],
    tracks: { half: 1.248, high: 0.479, front: -1.818, rear: 1.063, radius: 0.417, around: 5 },
  },
  excavator: {
    ring: [-0.45, 7.05, -1.05],
    muzzle: [-0.46, 7.52, -2.21],
    kick: 0.1,
    wheels: [],
    // The wheel is more than four metres high. It turns slowly, and stays off the ground.
    arm: {
      ...{ joint: [0, 2.75, -1.8], drum: [0, 3.15, -5.55], raised: 0.06 },
      ...{ lowest: 2.45, rate: 2.6, ready: 11 },
    },
    tracks: { half: 2.4, high: 0.81, front: -2.786, rear: 4, radius: 0.72, around: 4 },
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
