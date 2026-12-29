/** The shape of a slinger at one moment, and the bones for it. */

import * as THREE from "three";
import type { Foot } from "../gait.ts";
import { hinge, writeBones } from "../joints.ts";
import { tilt } from "../place.ts";
import { reach } from "../two-bones.ts";
import {
  BODY,
  BONES,
  HOMES,
  LANCE,
  LEG_BONES,
  LEGS,
  LINE,
  MIDDLE,
  SEAT,
  SPIKE,
  TAIL,
  TAIL_BONES,
  THIGH,
} from "./rig.ts";
import { HELD, hang, type Shape } from "./tail.ts";

/** Metres and radians. Leaning forward, turning right and rolling right are positive. */
export interface Pose {
  up: number;
  side: number;
  ahead: number;
  pitch: number;
  yaw: number;
  roll: number;
  climb: number;
  bank: number;
  tail: Shape;
  /** The whole tail against the body, towards whoever is not straight ahead. */
  turn: number;
  /** How much the tail goes by the ground and not by the body, from 0 to 1. */
  limp: number;
  /** How much of the way down to the ground the tail has come, from 0 to 1. */
  lies: number;
  /** How much of the lance has grown, from 0 to 1. */
  lance: number;
  /** Front left, front right, hind left, hind right. */
  feet: readonly Foot[];
}

export type Ground = (right: number, ahead: number) => number;

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const boneAt = (index: number) => bones[index] as THREE.Matrix4;
const [body, lance, fork] = [boneAt(BODY), boneAt(LANCE), boneAt(TAIL + TAIL_BONES - 1)];
const tail = bones.slice(TAIL, TAIL + TAIL_BONES);
const [root, slide, level] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
const v = () => new THREE.Vector3();
const [to, bulge, outwards, size] = [v(), v(), v(), v()];
/** Nothing of it is seen any more at this size, and its surface still has a front. */
const GONE = 0.02;
const ROOT = LINE[0] ?? MIDDLE;
const [at, own, flat] = [v(), new THREE.Quaternion(), new THREE.Quaternion()];

/** Turns whatever hangs on the root of the tail back towards how the ground lies. */
function lay(out: THREE.Matrix4, p: Pose): void {
  at.set(...ROOT).applyMatrix4(out);
  own.setFromRotationMatrix(out);
  tilt(level, p, 0, 0, 0, 0);
  hinge(level, [0, 0, 0], 0, p.turn, 0);
  own.slerp(flat.setFromRotationMatrix(level), p.limp);
  out.makeRotationFromQuaternion(own).setPosition(at);
  out.multiply(slide.makeTranslation(-ROOT[0], -ROOT[1], -ROOT[2]));
}

/** The body, and the tail on it. Only that of the dead goes by the ground. */
function hold(p: Pose, ground?: Ground): void {
  const [x, y, z] = MIDDLE;
  tilt(body, p, 0, x + p.side, y + p.up - z * p.climb, z - p.ahead);
  hinge(body, [0, 0, 0], p.pitch, p.yaw, p.roll);
  body.multiply(slide.makeTranslation(-x, -y, -z));
  hinge(root.copy(body), ROOT, 0, p.turn, 0);
  if (p.limp > 0) lay(root, p);
  hang(tail, root, p.tail, ground && p.lies > 0 ? { ground, part: p.lies } : undefined);
}

/** Where the lance sits: to the right and ahead of the middle of its feet, and over the ground. */
export function seatOf(p: Pose): { right: number; ahead: number; high: number } {
  hold(p);
  const { x, y, z } = at.set(...SEAT).applyMatrix4(fork);
  return { right: x, ahead: -z, high: y };
}

/** Writes the bones into an array, from some index on. `ground` is its height around the middle. */
export function bend(out: Float32Array, offset: number, p: Pose, ground: Ground): void {
  hold(p, ground);
  lance.copy(fork).multiply(slide.makeTranslation(...SEAT));
  lance.scale(size.setScalar(Math.max(GONE, p.lance)));
  lance.multiply(slide.makeTranslation(-SEAT[0], -SEAT[1], -SEAT[2]));
  p.feet.forEach(({ right, ahead, lift }, leg) => {
    const limb = LEG_BONES[leg];
    if (!limb) return;
    to.set(right, ground(right, ahead) + lift, -ahead);
    // The knees stick up and out, whatever it does, and those of the dead go by the ground.
    outwards.set(Math.sign(limb.root.x), 1.1, 0.7 * Math.sign(limb.root.z)).normalize();
    bulge.copy(outwards).transformDirection(body).lerp(outwards, p.limp);
    const first = LEGS + 2 * leg;
    reach(limb, body, to, bulge, boneAt(first + THIGH), boneAt(first + SPIKE));
  });
  writeBones(out, offset, bones);
}

/** Lower than the model was made, or its legs would be too straight for a step. */
export const STANDS_UP = -0.36;
export const REST: Pose = {
  up: STANDS_UP,
  side: 0,
  ahead: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  climb: 0,
  bank: 0,
  tail: HELD,
  turn: 0,
  limp: 0,
  lies: 0,
  lance: 1,
  feet: HOMES.map((home) => ({ ...home, lift: 0, turn: 0 })),
};
