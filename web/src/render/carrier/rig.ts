/**
 * Gives the brood carrier joints: a body, the soft sac on it, a small hood in
 * front, and four legs like pillars. Each hangs on a haunch that comes out of
 * the body to the side. It comes as one closed surface, so this decides for
 * every point which bones carry it.
 */

import * as THREE from "three";
import { Carriers, type Spot, step } from "../joints.ts";
import { type TwoBones, twoBones } from "../two-bones.ts";

export const [BODY, SAC, HOOD] = [0, 1, 2];
/** Each leg has four bones, the first of them at `LEGS`. */
export const [LEGS, LEG_PARTS] = [3, 4];
export const [HAUNCH, UPPER, LOWER, FOOT] = [0, 1, 2, 3];
export const BONES = LEGS + 4 * LEG_PARTS;

/** All of these are measured on the model, in metres. It faces -z. */
export const MIDDLE: Spot = [0, 1.7, 0];
export const NECK: Spot = [0, 2.1, -0.95];
/** What the sac stands on. */
export const SEAT: Spot = [0, 1.65, 0.15];

/** The right ones: where the haunch begins, the top of the pillar, its knee and its ankle. */
const FRONT: readonly [Spot, Spot, Spot, Spot] = [
  [0.65, 1.72, -0.7],
  [1.55, 1.78, -1.12],
  [1.63, 0.95, -1.2],
  [1.56, 0.4, -1.14],
];
const HIND: readonly [Spot, Spot, Spot, Spot] = [
  [0.65, 1.72, 0.75],
  [1.62, 1.78, 1.2],
  [1.7, 0.95, 1.29],
  [1.62, 0.4, 1.22],
];

export interface LegBones {
  hip: THREE.Vector3;
  /** From there to the top of the pillar. */
  haunch: THREE.Vector3;
  pillar: TwoBones;
}

const legOf = ([hip, top, knee, ankle]: typeof FRONT, side: number): LegBones => {
  const from = new THREE.Vector3(hip[0] * side, hip[1], hip[2]);
  const pillar = twoBones([top, knee, ankle], side);
  return { hip: from, haunch: pillar.root.clone().sub(from), pillar };
};
/** Front left, front right, hind left, hind right. */
export const LEG_BONES: readonly LegBones[] = [FRONT, HIND].flatMap((leg) => [
  legOf(leg, -1),
  legOf(leg, 1),
]);

type Home = { readonly right: number; readonly ahead: number };
const both = (right: number, ahead: number): [Home, Home] => [
  { right: -right, ahead },
  { right, ahead },
];
/** Where the middles of the feet belong, in the same order. */
export const HOMES: readonly Home[] = [...both(1.56, 1.12), ...both(1.61, -1.22)];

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
  const [out, ahead] = [Math.abs(x), -z];
  // The sac hangs over between the legs, and the haunches come out below it.
  const held = y < 1.25 ? 1 : limb(out, y, Math.abs(z));
  const first = LEGS + LEG_PARTS * ((ahead > 0 ? 0 : 2) + (x > 0 ? 1 : 0));
  const pillar = y < 1.3 ? 1 : step(1.18, 1.42, out);
  const [lower, foot] = [step(1.02, 0.9, y), step(0.46, 0.36, y)];
  carriers.add(first + HAUNCH, held * (1 - pillar));
  carriers.add(first + UPPER, held * pillar * (1 - lower));
  carriers.add(first + LOWER, held * pillar * lower * (1 - foot));
  carriers.add(first + FOOT, held * pillar * lower * foot);
  // The front of the sac leans over the hood.
  const front = step(0, 0.14, ahead - 0.88 - 0.45 * Math.max(0, y - 1.9));
  const hood = front * step(1.55, 1.8, y) * step(2.8, 2.62, y);
  const sac = step(1.75, 2.6, y);
  const rest = 1 - held;
  carriers.add(HOOD, rest * hood);
  carriers.add(SAC, rest * (1 - hood) * sac);
  carriers.add(BODY, rest * (1 - hood) * (1 - sac));
}

/** How much of a point belongs to a leg, up where that comes out of the body. */
const limb = (out: number, y: number, far: number): number =>
  step(0.6, 1.15, out) * step(0.3, 0.65, far) * step(2.2, 2.04, y);
