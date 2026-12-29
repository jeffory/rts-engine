/**
 * The joints of the guild's walker: a hull on four legs of three pieces each, a
 * cab that turns on it, a gun on the roof of that, and an arm that holds the
 * hammer. Its model comes with a mesh for each of them, by name.
 */

import type { Spot } from "../joints.ts";
import { type TwoBones, twoBones } from "../two-bones.ts";

export const [HULL, CAB, GUN, BOOM, STICK, HAMMER] = [0, 1, 2, 3, 4, 5];
/** Each leg has three bones, the first of them at `LEGS`. */
export const LEGS = 6;
export const [THIGH, SHIN, FOOT] = [0, 1, 2];
export const BONES = LEGS + 4 * 3;

const SINGLE: Readonly<Record<string, number>> = {
  hull: HULL,
  cab: CAB,
  gun: GUN,
  boom: BOOM,
  stick: STICK,
  hammer: HAMMER,
};
const LIMBS: Readonly<Record<string, number>> = { thigh: THIGH, shin: SHIN, foot: FOOT };

/** The bone for a mesh, such as `cab` or `shin 2`. */
export function boneOf(name: string): number | undefined {
  const [part = "", leg] = name.split(" ");
  const limb = LIMBS[part];
  if (leg === undefined || limb === undefined) return SINGLE[name];
  return LEGS + 3 * Number(leg) + limb;
}

/** Measured on the model, in metres. It faces -z. */
export const MIDDLE: Spot = [0, 1.37, 0];
export const RING: Spot = [0, 1.8, 0];
/** Of the arm, and the point of the chisel in its hammer. */
export const [ROOT, ELBOW, WRIST, TIP]: readonly [Spot, Spot, Spot, Spot] = [
  [0, 2.95, -0.85],
  [0, 4.2, -2.26],
  [0, 3.7, -3.54],
  [0.06, 2.11, -4.69],
];
/** What the gun turns on, and where its shots come out. */
export const MOUNT: Spot = [0, 3.6, 0.85];
export const MUZZLE: Spot = [0, 3.93, -0.7];
export const ARM: TwoBones = twoBones([ROOT, ELBOW, WRIST], 1);

/** One leg as [metres out from the middle, height]: hip, knee and ankle. All four are equal. */
const LEG = [
  [1.15, 1.37],
  [2.19, 2.28],
  [3.38, 0.38],
] as const;
/** Out from the middle to where the foot of the model is, and where it belongs. */
const [FOOT_M, STANDS_M] = [3.42, 3.1];

/** Which way each leg points, in radians: front left, front right, hind left, hind right. */
export const WAYS = [-1, 1, -3, 3].map((quarters) => (quarters * Math.PI) / 4);
const out = (way: number, metres: number, high: number): Spot => [
  metres * Math.sin(way),
  high,
  -metres * Math.cos(way),
];
export const LEG_BONES: readonly TwoBones[] = WAYS.map((way) => {
  const [hip, knee, ankle] = LEG.map(([metres, high]) => out(way, metres, high));
  return twoBones([hip ?? MIDDLE, knee ?? MIDDLE, ankle ?? MIDDLE], 1);
});

export interface Home {
  readonly right: number;
  readonly ahead: number;
}
const feet = (metres: number): readonly Home[] =>
  WAYS.map((way) => ({ right: metres * Math.sin(way), ahead: metres * Math.cos(way) }));
/** The middles of the soles in the model, and where they belong. That is closer, for the steps. */
export const [SOLES, HOMES] = [feet(FOOT_M), feet(STANDS_M)];
