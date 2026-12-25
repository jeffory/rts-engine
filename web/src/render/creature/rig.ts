/**
 * Gives the generated creature joints: a chest, a rump, a head, a tail in two
 * parts, four legs, and two arms that end in blades. It comes as one closed
 * surface, so this decides for every point which bones carry it.
 */

import * as THREE from "three";
import { along, Carriers, type Spot, step } from "../joints.ts";

export const BONES = 25;
export const [CHEST, RUMP, HEAD, TAIL, TAIL_END] = [0, 1, 2, 3, 4];
/** The first bone of each limb, left and right. The others follow. */
export const FRONT = [5, 8] as const;
export const HIND = [11, 15] as const;
export const ARM = [19, 22] as const;

/** Between two joints that bend like a knee, and what hangs on the end. */
export interface Limb {
  /** From the body outwards. */
  joints: readonly THREE.Vector3[];
  lengths: readonly number[];
  /** Which way the first joint after the body bulges, in the model. */
  bow: THREE.Vector3;
  /** Bring the first two bones from their places to the origin, along x. */
  homes: readonly THREE.Matrix4[];
}

export interface Rig {
  middle: Spot;
  waist: Spot;
  neck: Spot;
  tail: Spot;
  tailEnd: Spot;
  /** Left and right. */
  front: readonly Limb[];
  hind: readonly Limb[];
  arms: readonly Limb[];
}

/**
 * Measured on the right side of the model, in its own coordinates: metres,
 * facing -z. The left is the same to within 2 cm.
 */
const JOINTS = {
  // hip, knee, ankle, toes
  front: [
    [0.34, 0.88, -0.4],
    [0.53, 0.43, -0.17],
    [0.57, 0.14, -0.24],
    [0.6, 0, -0.46],
  ],
  // hip, knee, hock, ankle, toes
  hind: [
    [0.28, 0.93, 0.14],
    [0.41, 0.51, 0.1],
    [0.43, 0.53, 0.53],
    [0.5, 0.14, 0.48],
    [0.52, 0, 0.26],
  ],
  // shoulder, elbow, wrist, tip
  arm: [
    [0.34, 0.92, -0.8],
    [0.57, 0.6, -0.7],
    [0.58, 0.49, -1.03],
    [0.16, 0.01, -1.5],
  ],
} satisfies Record<string, Spot[]>;

const vector = ([x, y, z]: Spot, side: number) => new THREE.Vector3(x * side, y, z);

function limb(spots: readonly Spot[], side: number): Limb {
  const joints = spots.map((spot) => vector(spot, side));
  const [a, b, c] = joints as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const way = c.clone().sub(a).normalize();
  const bow = b.clone().sub(a);
  bow.addScaledVector(way, -bow.dot(way)).normalize();
  const axis = way.clone().cross(bow);
  return {
    joints,
    lengths: joints.slice(1).map((joint, i) => joint.distanceTo(joints[i] as THREE.Vector3)),
    bow,
    homes: [
      along(new THREE.Matrix4(), a, b, axis).invert(),
      along(new THREE.Matrix4(), b, c, axis).invert(),
    ],
  };
}

const sides = (spots: readonly Spot[]) => [limb(spots, -1), limb(spots, 1)];

export const RIG: Rig = {
  middle: [0, 0.95, -0.4],
  waist: [0, 0.98, -0.08],
  neck: [0, 1, -0.97],
  tail: [0, 0.96, 0.44],
  tailEnd: [0, 0.86, 0.92],
  front: sides(JOINTS.front),
  hind: sides(JOINTS.hind),
  arms: sides(JOINTS.arm),
};

/**
 * Where each limb leaves the body, as a point and a direction in x and y, and
 * how thick each of its bones is.
 */
const LIMBS = [
  {
    limbs: RIG.front,
    bones: FRONT,
    root: [0.35, 0.82],
    way: [0.6, -0.8],
    thick: [0.19, 0.17, 0.2],
    overhang: false,
    blades: false,
  },
  {
    limbs: RIG.hind,
    bones: HIND,
    root: [0.31, 0.94],
    way: [0.9, -0.44],
    thick: [0.26, 0.2, 0.17, 0.2],
    overhang: true,
    blades: false,
  },
  {
    limbs: RIG.arms,
    bones: ARM,
    root: [0.335, 0.92],
    way: [0.85, -0.53],
    thick: [0.2, 0.19, 0.2],
    overhang: false,
    blades: true,
  },
] as const;

/** The first bone of the limb that carries a point, or nothing for the body. */
const limbOf = (bone: number | undefined): number | undefined =>
  bone === undefined ? undefined : [...FRONT, ...HIND, ...ARM].filter((b) => b <= bone).at(-1);

/** Adds the bones to the geometry. */
export function giveJoints(geometry: THREE.BufferGeometry): void {
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  const point = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    point.fromBufferAttribute(at, i);
    const body = 1 - carryLimb(carriers, point);
    const { y, z } = point;
    const rump = step(-0.3, 0.12, z);
    const head = step(-0.9, -1.03, z) * step(1.32, 1.25, y);
    const tail = step(0.36, 0.56, z);
    const end = step(0.8, 1.05, z);
    carriers.add(CHEST, body * (1 - rump) * (1 - head));
    carriers.add(HEAD, body * (1 - rump) * head);
    carriers.add(RUMP, body * rump * (1 - tail));
    carriers.add(TAIL, body * rump * tail * (1 - end));
    carriers.add(TAIL_END, body * rump * tail * end);
    carriers.finish(i);
  }

  // Where two limbs touch, the surface runs from one to the other. High up they
  // hardly part, but further down it would stretch into a flap.
  const faces = Array.from(geometry.getIndex()?.array ?? []);
  const kept: number[] = [];
  for (let t = 0; t < faces.length; t += 3) {
    const corners = faces.slice(t, t + 3);
    const limbs = new Set(corners.map((i) => limbOf(carriers.main(i, 0.6))));
    limbs.delete(undefined);
    if (limbs.size < 2 || corners.every((i) => at.getY(i) > 0.68)) kept.push(...corners);
  }
  geometry.setIndex(kept);
  carriers.attach(geometry);
}

/** Lets the nearest limb carry a point, and returns how much of it. */
function carryLimb(carriers: Carriers, point: THREE.Vector3): number {
  const side = point.x > 0 ? 1 : 0;
  const wide = Math.abs(point.x);
  const nearest = LIMBS.map((kind) => {
    const joints = kind.limbs[side]?.joints ?? [];
    return { ...kind, ...nearestTo(joints, kind.thick, point) };
  }).reduce((a, b) => (b.far < a.far ? b : a));
  const { root, way, far, at, blades } = nearest;

  const out = (wide - root[0]) * way[0] + (point.y - root[1]) * way[1];
  // Past the first joint nothing belongs to the body.
  let held = at > 0.95 && far < 1.6 ? 1 : step(-0.05, 0.05, out) * (1 - step(0.95, 1.25, far));
  // Between the arms are the jaw and the chest.
  if (blades && point.y > 0.45 && at < 1.9) held *= step(0.24, 0.37, wide);
  // The body is narrow down here, so whatever is this far out is a limb.
  held = Math.max(held, step(0.3, 0.38, wide) * step(0.76, 0.66, point.y));
  if (held === 0) return 0;

  // One bone gives way to the next around each joint.
  const first = nearest.bones[side];
  const beyond = (joint: number) => step(joint - 0.16, joint + 0.16, at);
  // The back of the thigh hangs over the shin.
  const thigh = nearest.overhang ? step(0.54, 0.62, point.y) * step(0.38, 0.31, point.z) : 0;
  let left = held;
  for (let bone = nearest.thick.length - 1; bone >= 1; bone--) {
    const share = beyond(bone) * left;
    left -= share;
    const kept = bone === 1 ? share * thigh : 0;
    carriers.add(first + bone, share - kept);
    left += kept;
  }
  carriers.add(first, left);
  return held;
}

const [near, run] = [new THREE.Vector3(), new THREE.Vector3()];

/**
 * How far a point is from a limb, where 1 is as far as the limb is thick, and
 * how far along: 1.5 is halfway down the second bone.
 */
function nearestTo(
  joints: readonly THREE.Vector3[],
  thick: readonly number[],
  point: THREE.Vector3,
): { far: number; at: number } {
  let best = { far: Number.POSITIVE_INFINITY, at: 0 };
  joints.slice(1).forEach((to, i) => {
    const from = joints[i] as THREE.Vector3;
    run.subVectors(to, from);
    const t = Math.min(1, Math.max(0, near.subVectors(point, from).dot(run) / run.lengthSq()));
    const far = near.copy(from).addScaledVector(run, t).distanceTo(point) / (thick[i] ?? 1);
    if (far < best.far) best = { far, at: i + t };
  });
  return best;
}
