/**
 * How a creature holds itself. A pose says where the body, the feet and the
 * tips of the blades are. The joints in between follow from that.
 *
 * Angles are in radians. Leaning forward and turning right are positive. Limbs
 * are measured outwards from the middle, so both sides use the same numbers.
 */

import * as THREE from "three";
import { along, hinge, NUMBERS_PER_BONE, writeBones } from "../joints.ts";
import {
  ARM,
  BONES,
  CHEST,
  FRONT,
  HEAD,
  HIND,
  type Limb,
  RIG,
  RUMP,
  TAIL,
  TAIL_END,
} from "./rig.ts";

/** Numbers that `bend` writes. */
export const BONE_NUMBERS = BONES * NUMBERS_PER_BONE;

export interface Foot {
  /** Of the ankle, in metres outwards and ahead of the middle. */
  x: number;
  ahead: number;
  /** Of the sole above the ground. */
  lift: number;
  /** Heel up is positive. It then stands on its toes. */
  pitch: number;
  turn: number;
  /** 0 stands on the ground, 1 moves along with the body. */
  held: number;
}

export interface Arm {
  /** Of the tip of the blade. */
  x: number;
  up: number;
  ahead: number;
  /** Where the wrist would like to be. The length of the blade decides. */
  wristX: number;
  wristUp: number;
  wristAhead: number;
  /** 0 moves along with the chest, 1 is stuck in the ground. */
  planted: number;
}

export interface Pose {
  /** Of the body, from where it is in the model. */
  up: number;
  ahead: number;
  side: number;
  pitch: number;
  yaw: number;
  roll: number;
  /** Of the rump against the chest: down, to the left, and rolling. */
  tuck: number;
  curve: number;
  twist: number;
  nod: number;
  look: number;
  tail: number;
  wag: number;
  tailEnd: number;
  wagEnd: number;
  /**
   * How the ground tilts all of it: metres up for each metre ahead and to the
   * right. This is for whoever places it. `bend` leaves it out.
   */
  climb: number;
  bank: number;
  front: readonly [Foot, Foot];
  hind: readonly [Foot, Foot];
  arms: readonly [Arm, Arm];
}

const jointsOf = (limb: Limb | undefined, i: number) => limb?.joints[i] ?? new THREE.Vector3();
const footOf = (limb: Limb | undefined, i: number): Foot => {
  const { x, z } = jointsOf(limb, i);
  return { x, ahead: -z, lift: 0, pitch: 0, turn: 0, held: 0 };
};
export const FRONT_FOOT = footOf(RIG.front[1], 2);
export const HIND_FOOT = footOf(RIG.hind[1], 3);
const [wristAt, tipAt] = [jointsOf(RIG.arms[1], 2), jointsOf(RIG.arms[1], 3)];
export const RESTING_ARM: Arm = {
  x: tipAt.x,
  up: tipAt.y,
  ahead: -tipAt.z,
  wristX: wristAt.x,
  wristUp: wristAt.y,
  wristAhead: -wristAt.z,
  planted: 0,
};

/** As the model was made. */
export const REST: Pose = {
  up: 0,
  ahead: 0,
  side: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  tuck: 0,
  curve: 0,
  twist: 0,
  nod: 0,
  look: 0,
  tail: 0,
  wag: 0,
  tailEnd: 0,
  wagEnd: 0,
  climb: 0,
  bank: 0,
  front: [FRONT_FOOT, FRONT_FOOT],
  hind: [HIND_FOOT, HIND_FOOT],
  arms: [RESTING_ARM, RESTING_ARM],
};

/** From one thing made of numbers, at 0, to another like it, at 1. */
export function mix<T extends object>(a: T, b: T, t: number): T {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const out = (Array.isArray(a) ? [] : {}) as Record<string, unknown>;
  for (const [key, from] of Object.entries(a)) {
    const to = (b as Record<string, unknown>)[key];
    out[key] =
      typeof from === "number"
        ? from + ((to as number) - from) * t
        : mix(from as object, to as object, t);
  }
  return out as T;
}

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const boneAt = (index: number) => bones[index] as THREE.Matrix4;
const [chest, rump, head, tail, tailEnd] = [CHEST, RUMP, HEAD, TAIL, TAIL_END].map(boneAt) as [
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
];
const euler = new THREE.Euler();
const shift = new THREE.Matrix4();

/** Its height to the right and ahead of the middle. */
export type Ground = (right: number, ahead: number) => number;

/** Writes the bones into an array, from some index on. */
export function bend(out: Float32Array, offset: number, p: Pose, ground: Ground): void {
  chest.identity();
  hinge(chest, RIG.middle, p.pitch, p.yaw, p.roll, [p.side, p.up, -p.ahead]);
  rump.copy(chest);
  hinge(rump, RIG.waist, -p.tuck, p.curve, p.twist);
  head.copy(chest);
  hinge(head, RIG.neck, p.nod, p.look, 0);
  tail.copy(rump);
  hinge(tail, RIG.tail, p.tail, p.wag, 0);
  tailEnd.copy(tail);
  hinge(tailEnd, RIG.tailEnd, p.tailEnd, p.wagEnd, 0);
  for (const side of [0, 1] as const) {
    bendLeg(FRONT[side], RIG.front[side] as Limb, chest, p.front[side], side, ground);
    bendLeg(HIND[side], RIG.hind[side] as Limb, rump, p.hind[side], side, ground);
    bendArm(ARM[side], RIG.arms[side] as Limb, p.arms[side], side, ground);
  }
  writeBones(out, offset, bones);
}

const v = () => new THREE.Vector3();
const [root, knee, end, way, bow, axis, held, bone, tip, was] = [
  v(),
  v(),
  v(),
  v(),
  v(),
  v(),
  v(),
  v(),
  v(),
  v(),
];
const [carried, own, small] = [
  new THREE.Quaternion(),
  new THREE.Quaternion(),
  new THREE.Quaternion(),
];
const [moved, upright] = [new THREE.Matrix4(), new THREE.Quaternion()];
const RIGHTWARD = new THREE.Vector3(1, 0, 0);

/** Puts the first two bones between the body and `end`, which it may pull closer. */
function reach(first: number, limb: Limb, parent: THREE.Matrix4): void {
  const [a = 1, b = 1] = limb.lengths;
  root.copy(limb.joints[0] as THREE.Vector3).applyMatrix4(parent);
  way.subVectors(end, root);
  const far = Math.max(Math.abs(a - b) * 1.05, Math.min(way.length(), (a + b) * 0.998));
  way.normalize();
  end.copy(root).addScaledVector(way, far);
  bow.copy(limb.bow).transformDirection(parent);
  bow.addScaledVector(way, -bow.dot(way)).normalize();
  const half = (a * a - b * b + far * far) / (2 * far);
  knee
    .copy(root)
    .addScaledVector(way, half)
    .addScaledVector(bow, Math.sqrt(Math.max(0, a * a - half * half)));
  axis.crossVectors(way, bow);
  along(boneAt(first), root, knee, axis).multiply(limb.homes[0] as THREE.Matrix4);
  along(boneAt(first + 1), knee, end, axis).multiply(limb.homes[1] as THREE.Matrix4);
}

/** Hangs a bone on the one before it, turned no further than it takes to point along `bone`. */
function hang(index: number, limb: Limb, joint: number): void {
  const [from, to] = [limb.joints[joint], limb.joints[joint + 1]] as [THREE.Vector3, THREE.Vector3];
  own.setFromRotationMatrix(moved.extractRotation(boneAt(index - 1)));
  was.subVectors(to, from).normalize().applyQuaternion(own);
  small.setFromUnitVectors(was, held.copy(bone).normalize());
  boneAt(index)
    .makeRotationFromQuaternion(small.multiply(own))
    .setPosition(end)
    .multiply(shift.makeTranslation(-from.x, -from.y, -from.z));
}

/** From the ankle to the toes that it stands on, and to the heel. */
const [TOES_M, HEEL_M] = [0.215, 0.03];

function bendLeg(
  first: number,
  limb: Limb,
  parent: THREE.Matrix4,
  foot: Foot,
  side: 0 | 1,
  ground: Ground,
): void {
  const hind = limb.joints.length === 5;
  const ankle = limb.joints[hind ? 3 : 2] as THREE.Vector3;
  const out = side === 0 ? -1 : 1;
  const pivot = foot.pitch > 0 ? TOES_M : -HEEL_M;
  const [sin, cos] = [Math.sin(foot.pitch), Math.cos(foot.pitch)];
  const forward = pivot - pivot * cos + ankle.y * sin;
  const [x, ahead] = [
    out * (foot.x + Math.sin(foot.turn) * forward),
    foot.ahead + Math.cos(foot.turn) * forward,
  ];
  const above = foot.lift + ankle.y * cos + pivot * sin;
  carried.setFromRotationMatrix(moved.extractRotation(parent));
  end.set(x, ground(out * foot.x, foot.ahead) + above, -ahead);
  if (foot.held > 0) end.lerp(held.set(x, above, -ahead).applyMatrix4(parent), foot.held);
  upright.identity().slerp(carried, foot.held);
  upright.multiply(own.setFromEuler(euler.set(-foot.pitch, -foot.turn * out, 0, "YXZ")));

  if (!hind) {
    reach(first, limb, parent);
  } else {
    // The heel tips back as the foot goes ahead, and forward as it stays behind.
    const [hip, , hock] = limb.joints as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    was.copy(end).applyMatrix4(moved.copy(parent).invert()).sub(hip);
    const gone = -was.z + (ankle.z - hip.z);
    const lean = Math.max(-1, Math.min(0.8, gone * 0.95 - foot.pitch * 0.35));
    tip.copy(end);
    bone.subVectors(hock, ankle).applyAxisAngle(RIGHTWARD, lean).applyQuaternion(carried);
    end.add(bone);
    reach(first, limb, parent);
    bone.negate();
    hang(first + 2, limb, 2);
    end.add(bone);
  }
  boneAt(first + (hind ? 3 : 2))
    .makeRotationFromQuaternion(upright)
    .setPosition(end)
    .multiply(shift.makeTranslation(-ankle.x, -ankle.y, -ankle.z));
}

function bendArm(first: number, limb: Limb, arm: Arm, side: 0 | 1, ground: Ground): void {
  const out = side === 0 ? -1 : 1;
  const long = limb.lengths[2] ?? 1;
  const put = (to: THREE.Vector3, x: number, up: number, ahead: number, level: number) => {
    to.set(x * out, up, -ahead).applyMatrix4(chest);
    if (arm.planted > 0) to.lerp(held.set(x * out, up + level, -ahead), arm.planted);
  };
  const level = arm.planted > 0 ? ground(arm.x * out, arm.ahead) : 0;
  put(tip, arm.x, arm.up, arm.ahead, level);
  // A blow ends at the ground, however low the chest is.
  tip.y = Math.max(tip.y, ground(tip.x, -tip.z) + 0.01);
  put(end, arm.wristX, arm.wristUp, arm.wristAhead, level);
  // Nor does the wrist, which is thicker.
  end.y = Math.max(end.y, ground(end.x, -end.z) + 0.25);
  end.sub(tip).setLength(long).add(tip);
  reach(first, limb, chest);
  bone.subVectors(tip, end).normalize();
  // If the arm is too short for that, the tip goes further. Not into the ground.
  const steepest = Math.min(0.99, (ground(tip.x, -tip.z) + 0.01 - end.y) / long);
  if (bone.y < steepest) {
    const flat = Math.sqrt(1 - steepest * steepest) / Math.hypot(bone.x, bone.z);
    bone.set(bone.x * flat, steepest, bone.z * flat);
  }
  hang(first + 2, limb, 2);
}
