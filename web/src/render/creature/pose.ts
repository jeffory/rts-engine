/**
 * How a creature holds itself. A pose says where the body and the tips of its
 * six limbs are. The joints in between follow from that.
 *
 * Angles are in radians. Leaning forward and turning right are positive. Limbs
 * are measured outwards from the middle, so both sides use the same numbers.
 */

import * as THREE from "three";
import { along, hinge, NUMBERS_PER_BONE, writeBones } from "../joints.ts";
import { ARM, BODY, BONES, FRONT, HIND, HOOD, type Limb, RIG } from "./rig.ts";

/** Numbers that `bend` writes. */
export const BONE_NUMBERS = BONES * NUMBERS_PER_BONE;

export interface Reach {
  /** Of the tip, in metres outwards, up, and ahead of the middle. */
  x: number;
  up: number;
  ahead: number;
  /**
   * Where the ankle would like to be, as seen from the body. The length of the
   * spike decides.
   */
  ankleX: number;
  ankleUp: number;
  ankleAhead: number;
  /** 0 moves along with the body, 1 is stuck in the ground. */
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
  /** Of the hood against the body. */
  nod: number;
  look: number;
  tip: number;
  /**
   * How the ground tilts all of it: metres up for each metre ahead and to the
   * right. This is for whoever places it. `bend` leaves it out.
   */
  climb: number;
  bank: number;
  arms: readonly [Reach, Reach];
  front: readonly [Reach, Reach];
  hind: readonly [Reach, Reach];
}

const standing = ({ joints: [, , ankle, tip] }: Limb): Reach => {
  return {
    x: tip.x,
    up: tip.y,
    ahead: -tip.z,
    ankleX: ankle.x,
    ankleUp: ankle.y,
    ankleAhead: -ankle.z,
    planted: 1,
  };
};
export const ARM_REST = standing(RIG.arms[1]);
export const FRONT_REST = standing(RIG.front[1]);
export const HIND_REST = standing(RIG.hind[1]);

/** As the model was made. */
export const REST: Pose = {
  up: 0,
  ahead: 0,
  side: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  nod: 0,
  look: 0,
  tip: 0,
  climb: 0,
  bank: 0,
  arms: [ARM_REST, ARM_REST],
  front: [FRONT_REST, FRONT_REST],
  hind: [HIND_REST, HIND_REST],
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
const [body, hood] = [boneAt(BODY), boneAt(HOOD)];

/** Its height to the right and ahead of the middle. */
export type Ground = (right: number, ahead: number) => number;

/** Writes the bones into an array, from some index on. */
export function bend(out: Float32Array, offset: number, p: Pose, ground: Ground): void {
  body.identity();
  hinge(body, RIG.middle, p.pitch, p.yaw, p.roll, [p.side, p.up, -p.ahead]);
  hood.copy(body);
  hinge(hood, RIG.neck, p.nod, p.look, p.tip);
  for (const side of [0, 1] as const) {
    bendLimb(ARM[side], RIG.arms[side], p.arms[side], side, ground);
    bendLimb(FRONT[side], RIG.front[side], p.front[side], side, ground);
    bendLimb(HIND[side], RIG.hind[side], p.hind[side], side, ground);
  }
  writeBones(out, offset, bones);
}

const v = () => new THREE.Vector3();
const [hip, knee, ankle, tip] = [v(), v(), v(), v()];
const [way, bow, axis, held, was] = [v(), v(), v(), v(), v()];
const [own, small] = [new THREE.Quaternion(), new THREE.Quaternion()];
const [moved, shift] = [new THREE.Matrix4(), new THREE.Matrix4()];
/** Ankles and knees are thick, and stay this far above the ground. */
const [ANKLE_M, KNEE_M] = [0.16, 0.08];

/** Turns `bow` about `way`, just so far that it points up by this much. */
function swingUp(least: number): void {
  // Straight up, but square to the way, and square to both.
  held.set(0, 1, 0).addScaledVector(way, -way.y).normalize();
  was.crossVectors(way, held);
  const up = Math.min(1, least / held.y);
  const aside = Math.sqrt(1 - up * up) * (bow.dot(was) < 0 ? -1 : 1);
  bow.copy(held).multiplyScalar(up).addScaledVector(was, aside);
}

function bendLimb(first: number, limb: Limb, to: Reach, side: 0 | 1, ground: Ground): void {
  const out = side === 0 ? -1 : 1;
  const [thigh, shin, spike] = limb.lengths;
  hip.copy(limb.joints[0]).applyMatrix4(body);
  tip.set(to.x * out, to.up, -to.ahead).applyMatrix4(body);
  if (to.planted > 0) {
    const level = ground(to.x * out, to.ahead);
    tip.lerp(held.set(to.x * out, to.up + level, -to.ahead), to.planted);
  }
  // A blow ends at the ground, however low the body is.
  tip.y = Math.max(tip.y, ground(tip.x, -tip.z));
  ankle.set(to.ankleX * out, to.ankleUp, -to.ankleAhead).applyMatrix4(body);
  ankle.y = Math.max(ankle.y, ground(ankle.x, -ankle.z) + ANKLE_M);
  // As far from the tip as the spike is long, and no further from the hip than
  // the leg can reach. Usually the first try is right.
  const [least, most] = [Math.abs(thigh - shin) * 1.05, (thigh + shin) * 0.998];
  for (let i = 0; i < 6; i++) {
    ankle.sub(tip).setLength(spike).add(tip);
    const far = ankle.distanceTo(hip);
    if (far >= least && far <= most) break;
    ankle
      .sub(hip)
      .setLength(Math.min(most, Math.max(least, far)))
      .add(hip);
  }

  // The knee is on the side to which it bulges, unless the ground is there.
  way.subVectors(ankle, hip);
  const far = way.length();
  way.normalize();
  const half = (thigh * thigh - shin * shin + far * far) / (2 * far);
  const bulge = Math.sqrt(Math.max(0, thigh * thigh - half * half));
  knee.copy(hip).addScaledVector(way, half);
  bow.copy(limb.bow).transformDirection(body);
  bow.addScaledVector(way, -bow.dot(way)).normalize();
  const lowest = ground(knee.x, -knee.z) + KNEE_M;
  if (knee.y + bulge * bow.y < lowest) swingUp((lowest - knee.y) / bulge);
  knee.addScaledVector(bow, bulge);
  axis.crossVectors(way, bow);
  along(boneAt(first), hip, knee, axis).multiply(limb.homes[0]);
  along(boneAt(first + 1), knee, ankle, axis).multiply(limb.homes[1]);

  // The spike turns no further than it takes to point at the tip.
  const from = limb.joints[2];
  own.setFromRotationMatrix(moved.extractRotation(boneAt(first + 1)));
  was.subVectors(limb.joints[3], from).normalize().applyQuaternion(own);
  small.setFromUnitVectors(was, held.subVectors(tip, ankle).normalize());
  boneAt(first + 2)
    .makeRotationFromQuaternion(small.multiply(own))
    .setPosition(ankle)
    .multiply(shift.makeTranslation(-from.x, -from.y, -from.z));
}
