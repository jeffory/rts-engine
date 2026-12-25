/**
 * Gives the creature joints: a body, the hood over it, four legs, and two arms
 * that end in blades. It comes as one closed surface, so this decides for every
 * point which bones carry it.
 */

import * as THREE from "three";
import { along, Carriers, type Spot, step } from "../joints.ts";

export const BONES = 20;
export const [BODY, HOOD] = [0, 1];
/** The first bone of each limb, left and right. The other two follow. */
export const ARM = [2, 5] as const;
export const FRONT = [8, 11] as const;
export const HIND = [14, 17] as const;

/**
 * All six are built alike: a thigh down to the knee, a shin up to the ankle,
 * and from there a long spike down to the ground. On the arms it is a blade.
 */
export interface Limb {
  /** Hip, knee, ankle and tip. */
  joints: readonly [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  lengths: readonly [thigh: number, shin: number, spike: number];
  /** Which way the knee bulges, in the model. */
  bow: THREE.Vector3;
  /** Bring the thigh and the shin from their places to the origin, along x. */
  homes: readonly [THREE.Matrix4, THREE.Matrix4];
}

/** Left and right. */
type Pair = readonly [Limb, Limb];

export interface Rig {
  middle: Spot;
  neck: Spot;
  arms: Pair;
  front: Pair;
  hind: Pair;
}

/**
 * Measured on the right side of the model, in its own coordinates: metres,
 * facing -z. The left is the same to within 1 cm.
 */
const JOINTS = {
  arm: [
    [0.27, 1.2, -0.2],
    [0.39, 0.915, -0.335],
    [0.47, 1.12, -0.51],
    [0.5, 0, -0.785],
  ],
  front: [
    [0.2, 1.19, 0.02],
    [0.35, 0.86, 0.07],
    [0.7, 1.09, 0.125],
    [1.09, 0, 0.135],
  ],
  hind: [
    [0.115, 1.18, 0.205],
    [0.225, 0.845, 0.31],
    [0.395, 1.09, 0.585],
    [0.56, 0, 0.8],
  ],
} satisfies Record<string, readonly [Spot, Spot, Spot, Spot]>;

function limb(spots: readonly [Spot, Spot, Spot, Spot], side: number): Limb {
  const at = ([x, y, z]: Spot) => new THREE.Vector3(x * side, y, z);
  const joints = [at(spots[0]), at(spots[1]), at(spots[2]), at(spots[3])] as const;
  const [hip, knee, ankle, tip] = joints;
  const way = ankle.clone().sub(hip).normalize();
  const bow = knee.clone().sub(hip);
  bow.addScaledVector(way, -bow.dot(way)).normalize();
  const axis = way.clone().cross(bow);
  return {
    joints,
    lengths: [hip.distanceTo(knee), knee.distanceTo(ankle), ankle.distanceTo(tip)],
    bow,
    homes: [
      along(new THREE.Matrix4(), hip, knee, axis).invert(),
      along(new THREE.Matrix4(), knee, ankle, axis).invert(),
    ],
  };
}

const both = (spots: readonly [Spot, Spot, Spot, Spot]): Pair => [limb(spots, -1), limb(spots, 1)];

export const RIG: Rig = {
  middle: [0, 1.3, 0],
  neck: [0, 1.38, 0.1],
  arms: both(JOINTS.arm),
  front: both(JOINTS.front),
  hind: both(JOINTS.hind),
};

/** How thick the limbs are, in metres from the middle. */
const LIMBS = [
  { limbs: RIG.arms, bones: ARM, leg: 0.065, spike: 0.1 },
  { limbs: RIG.front, bones: FRONT, leg: 0.065, spike: 0.07 },
  { limbs: RIG.hind, bones: HIND, leg: 0.06, spike: 0.055 },
] as const;
/** The spikes go on past the ankle, by this share of their length. */
const PAST_ANKLE = 0.15;
/** Lower than the first and further out than the second there are only limbs. */
const [BELLY_M, BELLY_WIDE_M] = [0.93, 0.37];
/** Above this there is only the hood. */
const HIGHEST_LIMB_M = 1.31;

/** Adds the bones to the geometry. */
export function giveJoints(geometry: THREE.BufferGeometry): void {
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  const point = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    point.fromBufferAttribute(at, i);
    const body = 1 - (point.y < HIGHEST_LIMB_M ? carryLimb(carriers, point) : 0);
    // The rim of the hood hangs lower the further out it is.
    const hood = step(1.3, 1.4, point.y + 0.25 * Math.max(0, Math.hypot(point.x, point.z) - 0.4));
    carriers.add(HOOD, body * hood);
    carriers.add(BODY, body * (1 - hood));
    carriers.finish(i);
  }
  carriers.attach(geometry);
}

const [start, near, run] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/** How far along the way between two joints a point is, and how far from it. */
function beside(from: THREE.Vector3, to: THREE.Vector3, point: THREE.Vector3) {
  run.subVectors(to, from);
  const along = near.subVectors(point, from).dot(run) / run.lengthSq();
  const t = Math.min(1, Math.max(0, along));
  return { t, far: near.copy(from).addScaledVector(run, t).distanceTo(point) };
}

/** Lets the nearest limb carry a point, and returns how much of it. */
function carryLimb(carriers: Carriers, point: THREE.Vector3): number {
  const side = point.x > 0 ? 1 : 0;
  const [nearest] = LIMBS.map(({ limbs, bones, leg, spike }) => {
    const [hip, knee, ankle, tip] = limbs[side].joints;
    const parts = [
      beside(hip, knee, point),
      beside(knee, ankle, point),
      beside(start.copy(ankle).lerp(tip, -PAST_ANKLE), tip, point),
    ] as const;
    const far = [parts[0].far / leg, parts[1].far / leg, parts[2].far / spike] as const;
    return { first: bones[side], parts, far, least: Math.min(...far) };
  }).sort((a, b) => a.least - b.least);
  // Further away it is the belly, or the inside of the hood.
  const inside = point.y > BELLY_M && Math.abs(point.x) < BELLY_WIDE_M;
  if (!nearest || (inside && nearest.least > 1.9)) return 0;

  const { first, parts, far, least } = nearest;
  const [thigh, shin] = parts;
  if (least === far[2]) {
    carriers.add(first + 2, 1);
    return 1;
  }
  // One bone gives way to the next around each joint.
  const along = least === far[1] ? 1 + shin.t : thigh.t;
  const lower = step(0.8, 1.2, along);
  const spike = step(1.8, 2, along);
  // The thigh grows out of the belly, which is much wider.
  const held = along > 0.7 ? 1 : step(0.05, 0.45, along) * step(1.9, 1.3, least);
  carriers.add(first, held * (1 - lower));
  carriers.add(first + 1, held * lower * (1 - spike));
  carriers.add(first + 2, held * spike);
  return held;
}
