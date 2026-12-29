/** The shape of a walker at one moment, and the bones for it. */

import * as THREE from "three";
import type { Foot } from "../gait.ts";
import { hinge, writeBones } from "../joints.ts";
import { tilt } from "../place.ts";
import { plant, reach, stand } from "../two-bones.ts";
import { type Arm, IDLE, POINTS } from "./arm.ts";
import {
  ARM,
  BONES,
  BOOM,
  CAB,
  FOOT,
  GUN,
  HAMMER,
  HOMES,
  HULL,
  LEG_BONES,
  LEGS,
  MIDDLE,
  MOUNT,
  RING,
  SHIN,
  SOLES,
  STICK,
  THIGH,
  WRIST,
} from "./rig.ts";

/** Metres and radians. Leaning forward, turning right and rolling right are positive. */
export interface Pose {
  up: number;
  side: number;
  ahead: number;
  pitch: number;
  roll: number;
  climb: number;
  bank: number;
  /** How far the cab is turned to the right of the hull, and how it rocks on that. */
  cab: number;
  nod: number;
  /** Where the gun points against the hull, how far up, and how far it is thrown back, from 0 to 1. */
  gun: number;
  raised: number;
  recoil: number;
  arm: Arm;
  /** Front left, front right, hind left, hind right. */
  feet: readonly Foot[];
}

export type Ground = (right: number, ahead: number) => number;

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const boneAt = (index: number) => bones[index] as THREE.Matrix4;
const [hull, cab, gun, boom, stick, hammer] = [HULL, CAB, GUN, BOOM, STICK, HAMMER].map(boneAt) as [
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
];
const slide = new THREE.Matrix4();
const [to, bulge, still, up] = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Matrix4(),
  new THREE.Vector3(0, 1, 0),
];
/** The soles reach so far to each side. */
const SOLE_M = 0.35;
const KICK_M = 0.18;

/** Writes the bones into an array, from some index on. `ground` is its height around the middle. */
export function bend(out: Float32Array, offset: number, p: Pose, ground: Ground): void {
  const [x, y, z] = MIDDLE;
  tilt(hull, p, 0, x + p.side, y + p.up, z - p.ahead);
  hinge(hull, [0, 0, 0], p.pitch, 0, p.roll);
  hull.multiply(slide.makeTranslation(-x, -y, -z));
  hinge(cab.copy(hull), RING, p.nod, p.cab, 0);
  hinge(gun.copy(cab), MOUNT, -p.raised, p.gun - p.cab, 0);
  gun.multiply(slide.makeTranslation(0, 0, KICK_M * p.recoil));
  bendArm(p.arm);
  p.feet.forEach((foot, leg) => {
    const [limb, sole, home] = [LEG_BONES[leg], SOLES[leg], HOMES[leg]];
    if (!limb || !sole || !home) return;
    const first = LEGS + 3 * leg;
    const under = boneAt(first + FOOT);
    plant(under, foot, sole, ground, SOLE_M);
    bulge.copy(limb.bow).transformDirection(hull);
    stand(limb, hull, under, bulge, boneAt(first + THIGH), boneAt(first + SHIN));
  });
  writeBones(out, offset, bones);
}

/** All of it as seen from the cab, which it hangs on. */
function bendArm({ ahead, high, points }: Arm): void {
  reach(ARM, still, to.set(0, high, -ahead), up, boom, stick);
  hammer.makeTranslation(0, 0, 0);
  hinge(hammer, WRIST, POINTS - points, 0, 0, [0, high - WRIST[1], -ahead - WRIST[2]]);
  for (const bone of [boom, stick, hammer]) bone.premultiply(cab);
}

export const REST: Pose = {
  up: 0,
  side: 0,
  ahead: 0,
  pitch: 0,
  roll: 0,
  climb: 0,
  bank: 0,
  cab: 0,
  nod: 0,
  gun: 0,
  raised: 0,
  recoil: 0,
  arm: IDLE,
  feet: HOMES.map((home) => ({ ...home, lift: 0, turn: 0 })),
};
