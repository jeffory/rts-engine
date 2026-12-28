/**
 * How the breaker holds itself. A pose says where the hips, the feet and the
 * hammers are, and the joints in between follow from that. Leaning forward and
 * turning right are positive.
 */

import * as THREE from "three";
import type { Foot } from "../gait.ts";
import { hinge, writeBones } from "../joints.ts";
import { tilt } from "../place.ts";
import { reach } from "../two-bones.ts";
import {
  ARM_BONES,
  ARMS,
  BONES,
  CHEST,
  CORNERS,
  FOOT,
  HAMMER,
  HAMMERS,
  HIPS,
  HOMES,
  HOOD,
  LEG_BONES,
  LEGS,
  MIDDLE,
  NECK,
  SHIN,
  THIGH,
  UPPER,
  WAIST,
} from "./rig.ts";

/** Where the middle of a hammer is, and how far its lowest corner is above the ground. */
export interface Hammer extends Foot {
  /** The elbow is behind the arm at 0, and beside it at 1. */
  out: number;
}

export interface Pose {
  /** Of the hips, from where they are in the model. */
  up: number;
  side: number;
  ahead: number;
  pitch: number;
  yaw: number;
  roll: number;
  /** Of the chest against the hips, at the waist. */
  bow: number;
  twist: number;
  sway: number;
  /** Of the hood against the chest. */
  nod: number;
  look: number;
  /** Of the ground: metres up for each metre ahead and to the right. */
  climb: number;
  bank: number;
  /** How far behind its place all of it is, for whoever places it. `bend` leaves it out. */
  back: number;
  /** Front left, front right, hind left, hind right. */
  feet: readonly Foot[];
  hammers: readonly [Hammer, Hammer];
}

export type Ground = (right: number, ahead: number) => number;

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const boneAt = (index: number) => bones[index] as THREE.Matrix4;
const [hips, chest, hood] = [boneAt(HIPS), boneAt(CHEST), boneAt(HOOD)];
const slide = new THREE.Matrix4();
const [to, bulge, corner] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
/** It stands on so much of a foot to each side, and tilts it no further than this. */
const [SOLE_M, MOST_TILT] = [0.1, 0.8];
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

/** Writes the bones into an array, from some index on. `ground` is its height around the middle. */
export function bend(out: Float32Array, offset: number, p: Pose, ground: Ground): void {
  const [x, y, z] = MIDDLE;
  tilt(hips, p, 0, x + p.side, y + p.up - z * p.climb, z - p.ahead);
  hinge(hips, [0, 0, 0], p.pitch, p.yaw, p.roll);
  hips.multiply(slide.makeTranslation(-x, -y, -z));
  hinge(chest.copy(hips), WAIST, p.bow, p.twist, p.sway);
  hinge(hood.copy(chest), NECK, p.nod, p.look, 0);
  p.feet.forEach((foot, leg) => {
    bendLeg(leg, foot, ground);
  });
  bendArm(0, p.hammers[0], ground);
  bendArm(1, p.hammers[1], ground);
  writeBones(out, offset, bones);
}

/** A foot is flat on the ground, and the leg reaches for it. */
function bendLeg(leg: number, { right, ahead, lift, turn }: Foot, ground: Ground): void {
  const [home, limb] = [HOMES[leg], LEG_BONES[leg]];
  if (!home || !limb) return;
  const first = LEGS + 3 * leg;
  const over = (r: number, a: number) =>
    limit(MOST_TILT, (ground(right + r, ahead + a) - ground(right - r, ahead - a)) / (2 * SOLE_M));
  const slope = { climb: over(0, SOLE_M), bank: over(SOLE_M, 0) };
  const foot = boneAt(first + FOOT);
  tilt(foot, slope, turn, right, ground(right, ahead) + lift, -ahead);
  foot.multiply(slide.makeTranslation(-home.right, 0, home.ahead));
  to.copy(limb.end).applyMatrix4(foot);
  bulge.copy(limb.bow).transformDirection(hips);
  const shin = boneAt(first + SHIN);
  if (reach(limb, hips, to, bulge, boneAt(first + THIGH), shin) < 1e-3) return;
  // The leg is not that long, and takes the foot along.
  corner.copy(limb.end).applyMatrix4(shin).sub(to);
  foot.premultiply(slide.makeTranslation(corner));
}

/** An arm swings its hammer about, which has no joint of its own, onto whichever corner is lowest. */
function bendArm(side: 0 | 1, { right, ahead, lift, out }: Hammer, ground: Ground): void {
  const [limb, first, way] = [ARM_BONES[side], ARMS[side], side === 0 ? -1 : 1];
  const [upper, hammer] = [boneAt(first + UPPER), boneAt(first + HAMMER)];
  bulge
    .copy(limb.bow)
    .transformDirection(chest)
    .multiplyScalar(1 - out);
  bulge.x += way * out;
  bulge.y += 0.1 * out;
  const floor = ground(right, ahead) + lift;
  let half = limb.end.y;
  // How far down it reaches depends on how the arm is held, and that on where it is.
  for (let i = 0; i < 3; i++) {
    reach(limb, chest, to.set(right, floor + half, -ahead), bulge, upper, hammer);
    let lowest = Number.POSITIVE_INFINITY;
    for (const [x, y, z] of CORNERS) {
      lowest = Math.min(lowest, corner.set(x * way, y, z).applyMatrix4(hammer).y);
    }
    half = corner.copy(limb.end).applyMatrix4(hammer).y - lowest;
  }
}

const flat = { lift: 0, turn: 0 };
/** As the model was made. */
export const REST: Pose = {
  up: 0,
  side: 0,
  ahead: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  bow: 0,
  twist: 0,
  sway: 0,
  nod: 0,
  look: 0,
  climb: 0,
  bank: 0,
  back: 0,
  feet: HOMES.map((home) => ({ ...home, ...flat })),
  hammers: [
    { ...HAMMERS[0], ...flat, out: 0 },
    { ...HAMMERS[1], ...flat, out: 0 },
  ],
};
