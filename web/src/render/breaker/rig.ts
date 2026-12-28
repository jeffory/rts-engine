/**
 * Gives the breaker joints: hips, a chest, the hood on it, two arms that end in
 * hammers, and four short legs. It comes as one closed surface, so this decides
 * for every point which bones carry it.
 */

import type * as THREE from "three";
import { Carriers, type Spot, step } from "../joints.ts";
import { type TwoBones, twoBones } from "../two-bones.ts";

export const [HIPS, CHEST, HOOD] = [0, 1, 2];
/** The first bone of each arm, left and right. The one after it holds the hammer. */
export const ARMS = [3, 5] as const;
export const [UPPER, HAMMER] = [0, 1];
/** Each leg has three bones, the first of them at `LEGS`. */
export const LEGS = 7;
export const [THIGH, SHIN, FOOT] = [0, 1, 2];
export const BONES = LEGS + 4 * 3;

/** All of these are measured on the model, in metres. It faces -z. */
export const MIDDLE: Spot = [0, 1, 0.38];
export const WAIST: Spot = [0, 1.32, 0.33];
export const NECK: Spot = [0, 2.45, 0.15];

/** The right one: shoulder, elbow, and the middle of the hammer. */
const ARM: readonly [Spot, Spot, Spot] = [
  [0.86, 2.3, 0.1],
  [1.1, 1.86, 0.28],
  [1.72, 0.4, -0.55],
];
/** The right ones: hip, knee and ankle. */
const FRONT: readonly [Spot, Spot, Spot] = [
  [0.2, 0.86, 0.28],
  [0.5, 0.72, -0.02],
  [0.5, 0.14, 0.02],
];
const HIND: readonly [Spot, Spot, Spot] = [
  [0.18, 0.86, 0.52],
  [0.53, 0.72, 0.69],
  [0.56, 0.14, 0.84],
];

export const ARM_BONES: readonly [TwoBones, TwoBones] = [twoBones(ARM, -1), twoBones(ARM, 1)];
/** Front left, front right, hind left, hind right. */
export const LEG_BONES: readonly TwoBones[] = [FRONT, HIND].flatMap((leg) => [
  twoBones(leg, -1),
  twoBones(leg, 1),
]);

type Home = { readonly right: number; readonly ahead: number };
const both = (right: number, ahead: number): [Home, Home] => [
  { right: -right, ahead },
  { right, ahead },
];
/** Where the middles of the feet belong, in the same order, and those of the hammers. */
export const HOMES: readonly Home[] = [...both(0.53, 0), ...both(0.6, -0.88)];
export const HAMMERS: readonly [Home, Home] = both(1.72, 0.55);

/** The corners of the right hammer: whichever is lowest touches the ground. */
export const CORNERS: readonly Spot[] = [
  [1.51, 0.08, -0.84],
  [2.07, 0.08, -0.62],
  [1.57, 0.09, -0.18],
  [1.98, 0.06, -0.66],
  [2.08, 0.13, -0.73],
  [1.49, 0.13, -0.18],
  [2.0, 0.19, -0.36],
  [1.33, 0.19, -0.53],
  [1.53, 0.15, -0.9],
  [2.13, 0.65, -0.84],
  [1.45, 0.61, -0.93],
  [1.71, 0.48, -0.99],
  [2.14, 0.55, -0.75],
  [2.03, 0.33, -0.35],
  [1.49, 0.96, 0.1],
  [1.28, 0.98, -0.06],
];

/** Further out than the first is the arm, up to the second, where the hood begins. */
const [ARMPIT_M, RIM_M] = [0.72, 2.44];
/** Higher than this there are no legs, and further out than the second neither. */
const [KNEES_M, FEET_M] = [1, 1.05];
/** Between the front legs and the hind ones. */
const BETWEEN_Z = 0.44;

/** Adds the bones to the geometry. */
export function giveJoints(geometry: THREE.BufferGeometry): void {
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  for (let i = 0; i < at.count; i++) {
    carry(carriers, at.getX(i), at.getY(i), at.getZ(i));
    carriers.finish(i);
  }
  carriers.attach(geometry);
}

function carry(carriers: Carriers, x: number, y: number, z: number): void {
  const [side, out] = [x > 0 ? 1 : 0, Math.abs(x)];
  if (y < KNEES_M ? out > FEET_M : out > ARMPIT_M && y < RIM_M) {
    const arm = ARMS[side === 0 ? 0 : 1];
    // The shoulder grows out of the chest, and there is nothing else further down.
    const held = y < 1.9 ? 1 : step(ARMPIT_M, 0.98, out);
    const hammer = step(1.98, 1.78, y + 0.5 * (1.1 - out));
    carriers.add(CHEST, 1 - held);
    carriers.add(arm + UPPER, held * (1 - hammer));
    carriers.add(arm + HAMMER, held * hammer);
    return;
  }
  if (y < KNEES_M) {
    const leg = LEGS + 3 * ((z < BETWEEN_Z ? 0 : 2) + side);
    // The knees stick up beside the hips.
    const held = y < 0.6 ? 1 : step(0.18, 0.36, out) * (out > 0.42 ? 1 : step(0.98, 0.82, y));
    const shin = Math.max(step(0.38, 0.5, out), step(0.74, 0.62, y));
    const foot = step(0.22, 0.12, y);
    carriers.add(HIPS, 1 - held);
    carriers.add(leg + THIGH, held * (1 - shin));
    carriers.add(leg + SHIN, held * shin * (1 - foot));
    carriers.add(leg + FOOT, held * shin * foot);
    return;
  }
  const chest = step(1.1, 1.55, y);
  // The rim of the hood hangs lower the further out it is.
  const hood = step(2.42, 2.6, y + 0.3 * Math.max(0, Math.hypot(x, z) - 0.6));
  carriers.add(HIPS, 1 - chest);
  carriers.add(CHEST, chest * (1 - hood));
  carriers.add(HOOD, chest * hood);
}
