/**
 * The parts of the regulars' gun drone: a body in a ring, a gun on each side of
 * that, and the blades between them. Its model comes with a mesh for each, by
 * name. The middle of the ring is at the origin, and it faces -z.
 */

import type { Spot } from "../joints.ts";

export const [HULL, GUNS, BLADES] = [0, 1, 3];
/** What is seen of the blades while they turn. It is made in code. */
export const BLUR = 4;
export const BONES = 5;

const NAMES: Readonly<Record<string, number>> = {
  hull: HULL,
  "gun 0": GUNS,
  "gun 1": GUNS + 1,
  rotor: BLADES,
};
export const boneOf = (name: string): number | undefined => NAMES[name];

/** Measured on the model, in metres. */
export const RING = 0.75;
/** How far the blades reach from the middle, how far from it they begin, and how high they turn. */
export const BLADE = { long: 0.517, root: 0.133, high: 0.147 };

const both = ([x, y, z]: Spot): readonly [Spot, Spot] => [
  [-x, y, z],
  [x, y, z],
];
/** The left one and the right one: what they turn on, and where shots come out. */
export const JOINTS = both([0.467, 0.146, -0.533]);
export const MUZZLES = both([0.463, 0.213, -0.922]);

const DIRECTIONS = 12;
/** All that can touch the ground when it lies there: the edges of the ring, and what sticks out. */
export const TOUCHES: readonly Spot[] = [
  ...Array.from({ length: DIRECTIONS }, (_, i) => (i * 2 * Math.PI) / DIRECTIONS).flatMap((turn) =>
    [
      [0.689, -0.117],
      [RING, 0],
      [0.667, 0.117],
    ].map(([far = 0, high = 0]): Spot => [far * Math.sin(turn), high, far * Math.cos(turn)]),
  ),
  // Its feet, its belly, its nose, its guns and the hub.
  ...both([0.367, -0.411, -0.333]),
  ...both([0.311, -0.411, -0.422]),
  ...both([0.111, -0.367, -0.311]),
  ...both([0.111, -0.356, 0.111]),
  ...both([0.133, -0.244, 0.289]),
  ...both([0.056, -0.078, -0.956]),
  ...both([0.044, 0.044, -0.956]),
  ...both([0.489, 0.274, -0.444]),
  ...both([0.444, 0.274, -0.667]),
  ...both([0.463, 0.233, -0.922]),
  [0, 0.197, 0],
];
