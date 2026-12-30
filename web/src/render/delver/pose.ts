/** The shape of a delver at one moment, and the bones for it. */

import * as THREE from "three";
import type { Foot } from "../gait.ts";
import { hinge, type Spot, writeBones } from "../joints.ts";
import { tilt } from "../place.ts";
import { reach, stand } from "../two-bones.ts";
import {
  ARM_BONES,
  ARMS,
  BLADE,
  BONES,
  CHEST,
  FOOT,
  HEAD,
  HOMES,
  LEG_BONES,
  LEG_PARTS,
  LEGS,
  LOINS,
  LOWER,
  MIDDLE,
  NECK,
  REAR,
  RUMP,
  SHIN,
  SHOVEL,
  SOLES,
  TAIL,
  THIGH,
  TRUNK,
  UPPER,
  WAIST,
  WRIST,
} from "./rig.ts";

/** Of one part against the one that it hangs on. */
export interface Bend {
  pitch: number;
  yaw: number;
  roll: number;
}

/** Where a shovel is. Both sides use the same numbers, measured outwards from the middle. */
export interface Shovel {
  /** Of the wrist, and how high that is over the ground. */
  aside: number;
  ahead: number;
  high: number;
  /** Compared to how it lies on the ground: with its claws down, and turned outwards. */
  pitch: number;
  yaw: number;
  roll: number;
  /** The elbow is behind the arm at 0, and beside it at 1. */
  out: number;
}

/** Metres and radians. Leaning forward, turning right and rolling right are positive. */
export interface Pose {
  up: number;
  side: number;
  ahead: number;
  pitch: number;
  yaw: number;
  roll: number;
  /** Of the ground: metres up for each metre ahead and to the right. */
  climb: number;
  bank: number;
  chest: Bend;
  head: Bend;
  rear: Bend;
  tail: Bend;
  /** Its rings are so much wider than they were made, as a share. */
  swell: number;
  /** How far its rear is pulled up to the front, in metres. */
  drawn: number;
  /** Front left, front right, hind left, hind right. */
  feet: readonly Foot[];
  shovels: readonly [Shovel, Shovel];
}

export type Ground = (right: number, ahead: number) => number;

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const boneAt = (index: number) => bones[index] as THREE.Matrix4;
const [head, chest, trunk, rear, tail] = [HEAD, CHEST, TRUNK, REAR, TAIL].map(boneAt) as [
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
];
const slide = new THREE.Matrix4();
const v = () => new THREE.Vector3();
const [to, bulge, own, size] = [v(), v(), v(), v()];
/** A shovel on the ground lies along it, and one so much higher does not care, in metres. */
const [LIES_M, MOST_TILT] = [0.5, 0.7];
/** From its wrist to the front and the back of what lies on the ground, and to each side. */
const [FROM_M, TO_M, WIDE_M] = [0.15, 0.85, 0.4];
/** A foot reaches so far to each side. */
const SOLE_M = 0.12;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

/** Wider around a point, but not longer. */
function swollen(bone: THREE.Matrix4, [x, y, z]: Spot, by: number): void {
  bone.multiply(slide.makeTranslation(x, y, z)).scale(size.set(1 + by, 1 + by, 1));
  bone.multiply(slide.makeTranslation(-x, -y, -z));
}

/** Writes the bones into an array, from some index on. `ground` is its height around the middle. */
export function bend(out: Float32Array, offset: number, p: Pose, ground: Ground): void {
  const [x, y, z] = MIDDLE;
  tilt(trunk, p, 0, x + p.side, y + p.up - z * p.climb, z - p.ahead);
  hinge(trunk, [0, 0, 0], p.pitch, p.yaw, p.roll);
  trunk.multiply(slide.makeTranslation(-x, -y, -z));
  hinge(chest.copy(trunk), WAIST, p.chest.pitch, p.chest.yaw, p.chest.roll);
  hinge(head.copy(chest), NECK, p.head.pitch, p.head.yaw, p.head.roll);
  hinge(rear.copy(trunk), LOINS, p.rear.pitch, p.rear.yaw, p.rear.roll, [0, 0, -p.drawn]);
  hinge(tail.copy(rear), RUMP, p.tail.pitch, p.tail.yaw, p.tail.roll);
  p.feet.forEach((foot, leg) => {
    bendLeg(leg, foot, ground);
  });
  bendArm(0, p.shovels[0], ground);
  bendArm(1, p.shovels[1], ground);
  // Its limbs hang on what does not breathe.
  swollen(chest, WAIST, 0.6 * p.swell);
  swollen(trunk, MIDDLE, p.swell);
  swollen(rear, LOINS, 0.8 * p.swell);
  writeBones(out, offset, bones);
}

/** A foot is flat on the ground, and the leg reaches for it. */
function bendLeg(leg: number, { right, ahead, lift, turn }: Foot, ground: Ground): void {
  const [limb, sole] = [LEG_BONES[leg], SOLES[leg]];
  if (!limb || !sole) return;
  const first = LEGS + LEG_PARTS * leg;
  const foot = boneAt(first + FOOT);
  const over = (r: number, a: number) =>
    limit(MOST_TILT, (ground(right + r, ahead + a) - ground(right - r, ahead - a)) / (2 * SOLE_M));
  const slope = { climb: over(0, SOLE_M), bank: over(SOLE_M, 0) };
  tilt(foot, slope, turn, right, ground(right, ahead) + lift, -ahead);
  foot.multiply(slide.makeTranslation(-sole[0], -sole[1], -sole[2]));
  const hip = leg < 2 ? trunk : rear;
  // The knees stick up and out, whatever it does.
  own.copy(limb.bow).transformDirection(hip);
  bulge.set(Math.sign(limb.root.x), 0.9, 0).normalize().add(own);
  stand(limb, hip, foot, bulge, boneAt(first + THIGH), boneAt(first + SHIN));
}

/** The arm reaches for the wrist, and the shovel is held as the pose says. */
function bendArm(side: 0 | 1, shovel: Shovel, ground: Ground): void {
  const { aside, ahead, high, pitch, yaw, roll, out } = shovel;
  const [limb, first, way] = [ARM_BONES[side], ARMS[side], side === 0 ? -1 : 1];
  const [upper, lower, blade] = [UPPER, LOWER, SHOVEL].map((part) => boneAt(first + part)) as [
    THREE.Matrix4,
    THREE.Matrix4,
    THREE.Matrix4,
  ];
  const right = way * aside;
  const [near, far] = [ground(right, ahead + FROM_M), ground(right, ahead + TO_M)];
  const [inner, outer] = [-1, 1].map((k) => ground(right + k * WIDE_M, ahead + 0.5)) as [
    number,
    number,
  ];
  const lies = 1 - Math.min(1, Math.max(0, (high - WRIST.high) / LIES_M));
  const slope = {
    climb: lies * limit(MOST_TILT, (far - near) / (TO_M - FROM_M)),
    bank: lies * limit(MOST_TILT, (outer - inner) / (2 * WIDE_M)),
  };
  // Where the ground rises ahead of it, the wrist has to be higher.
  const floor = (near + far) / 2 - (slope.climb * (FROM_M + TO_M)) / 2;
  to.set(right, floor + high, -ahead);
  bulge
    .copy(limb.bow)
    .transformDirection(chest)
    .multiplyScalar(1 - out);
  bulge.x += way * out;
  reach(limb, chest, to, bulge, upper, lower);
  const wrist = to.copy(limb.end).applyMatrix4(lower);
  tilt(blade, slope, way * yaw, wrist.x, wrist.y, wrist.z);
  hinge(blade, [0, 0, 0], pitch, 0, way * roll);
  blade.multiply(slide.makeTranslation(-limb.end.x, -limb.end.y, -limb.end.z));
}

/** The middle of a shovel in some pose, on level ground and as far as the arm reaches there. */
export function bladeOf(
  side: 0 | 1,
  { aside, ahead, high, pitch, yaw }: Shovel,
): { right: number; ahead: number; high: number } {
  const [, down, back] = BLADE;
  const long = -back * Math.cos(pitch) + down * Math.sin(pitch);
  const [out, on] = [aside + long * Math.sin(yaw), ahead + long * Math.cos(yaw)];
  const up = high + down * Math.cos(pitch) + back * Math.sin(pitch);
  return { right: side === 0 ? -out : out, ahead: on, high: Math.max(0, up) };
}

/** Lower than the model was made, or its legs would be too straight for a step. */
export const STANDS_UP = -0.1;
export const STRAIGHT: Bend = { pitch: 0, yaw: 0, roll: 0 };
/** As the model was made, and so high that nothing of the shovel is in the ground. */
export const LAID: Shovel = {
  aside: WRIST.aside,
  ahead: WRIST.ahead,
  high: WRIST.high - 0.05,
  pitch: 0,
  yaw: 0,
  roll: 0,
  out: 0,
};
export const REST: Pose = {
  up: STANDS_UP,
  side: 0,
  ahead: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  climb: 0,
  bank: 0,
  chest: STRAIGHT,
  head: STRAIGHT,
  rear: STRAIGHT,
  tail: STRAIGHT,
  swell: 0,
  drawn: 0,
  feet: HOMES.map((home) => ({ ...home, lift: 0, turn: 0 })),
  shovels: [LAID, LAID],
};
