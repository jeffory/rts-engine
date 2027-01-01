/**
 * Gives three creatures of the swarm their joints: the latcher, the quillback
 * and the burster. Each comes as one closed surface on four legs, so this
 * decides for every point which bones carry it.
 */

import * as THREE from "three";
import type { Build } from "../gait.ts";
import { Carriers, type Spot, step } from "../joints.ts";
import { type TwoBones, twoBones } from "../two-bones.ts";

/** What is special about each hangs on `PART`: a fan of quills, or a sack. */
export const [BODY, HEAD, PART, TAIL, TAIL_BONES] = [0, 1, 2, 3, 4];
/** Each leg has two bones, the first of them at `LEGS`. */
export const LEGS = TAIL + TAIL_BONES;
export const [THIGH, SHIN] = [0, 1];
export const BONES = LEGS + 4 * 2;

type Leg = readonly [hip: Spot, knee: Spot, foot: Spot];

/** Measured on the models, in metres. They face -z. */
export interface Beast {
  /** What the body turns about. */
  middle: Spot;
  /** From the ground to its belly. */
  belly: number;
  head: Spot;
  part: Spot;
  /** Where each piece of the tail begins, if it has one. */
  tail?: readonly Spot[];
  /** Front left, front right, hind left, hind right. */
  legs: readonly TwoBones[];
  /** What is ahead of this belongs to the front legs if it is part of a leg. */
  split: number;
  /** How far down a leg the body goes on, and how thick the leg is there. */
  hips: { from: number; to: number; thick: number };
  /** How close to the knee both halves of a leg carry a point. */
  knees: number;
  /** What can only be part of a leg, whatever it is close to. */
  legOnly: (x: number, y: number, z: number) => boolean;
  /** How much of a point that is no leg hangs on the head, the part and the tail. */
  shares: (x: number, y: number, z: number) => { head?: number; part?: number; tail?: number };
  build: Build;
  /** Where its shots come from, on its special part. */
  muzzle?: Spot;
}

const mirrored = ([hip, knee, foot]: Leg): TwoBones[] =>
  [-1, 1].map((side) => twoBones([hip, knee, foot], side));
const both = (right: number, ahead: number) => [
  { right: -right, ahead },
  { right, ahead },
];
/** Its trot is its walk with the front legs swapped. */
const TURNS: Build["turns"] = [
  [0.25, 0.5],
  [0.75, 1],
  [0, 0],
  [0.5, 0.5],
];

const LATCHER: Beast = {
  middle: [0, 0.27, -0.06],
  belly: 0.13,
  head: [0, 0.28, -0.52],
  part: [0, 0.27, -0.06],
  tail: [
    [0, 0.27, 0.48],
    [0, 0.24, 0.82],
    [0, 0.21, 1.14],
    [0, 0.18, 1.46],
  ],
  legs: [
    ...mirrored([
      [0.17, 0.22, -0.45],
      [0.43, 0.32, -0.5],
      [0.65, 0, -0.82],
    ]),
    ...mirrored([
      [0.19, 0.2, 0.32],
      [0.43, 0.32, 0.32],
      [0.72, 0, 0.07],
    ]),
  ],
  split: -0.2,
  hips: { from: 0, to: 0.07, thick: 0.1 },
  knees: 0.05,
  legOnly: (x) => Math.abs(x) > 0.25,
  shares: (_x, _y, z) => ({ head: step(-0.47, -0.58, z), tail: step(0.4, 0.56, z) }),
  build: {
    homes: [...both(0.62, 0.62), ...both(0.68, -0.17)],
    turns: TURNS,
    ...{ tread: [0.35, 0.6], furthest: 0.42, mostUp: 2, down: [0.65, 0.42] },
    ...{ high: [0.08, 0.14], stamps: 1, paces: [0.6, 4], sets: [0.25, 0.1], round: 0.7 },
    ...{ step: { seconds: 0.16, off: 0.08, turn: 9 }, quickest: 0.06 },
  },
};

const QUILLBACK: Beast = {
  middle: [0, 1.25, -0.1],
  belly: 1.03,
  head: [0, 1.3, -0.35],
  part: [0, 1.42, 0.08],
  // No two of its legs were made alike.
  legs: (
    [
      [
        [-0.33, 1.1, -0.55],
        [-0.9, 0.87, -0.6],
        [-0.85, 0.02, -1.2],
      ],
      [
        [0.38, 1.1, -0.55],
        [1, 0.87, -0.58],
        [1, 0.02, -1.25],
      ],
      [
        [-0.25, 1.12, 0.2],
        [-0.75, 1, 0.55],
        [-1, 0.04, 0.97],
      ],
      [
        [0.25, 1.12, 0.2],
        [0.72, 0.98, 0.7],
        [0.9, 0.02, 1.25],
      ],
    ] as const
  ).map((leg) => twoBones(leg, 1)),
  split: -0.1,
  hips: { from: 0.05, to: 0.24, thick: 0.16 },
  knees: 0.1,
  legOnly: (x, y, z) => y < 1 || (Math.abs(x) > 0.5 && y < (z < 0 ? 1.15 : 1.22)),
  shares: (_x, y, z) => ({
    part: Math.max(step(1.58, 1.74, y), step(0.24, 0.4, z) * step(1.2, 1.28, y)),
  }),
  build: {
    homes: [...both(0.95, 0.95), ...both(0.9, -0.62)],
    turns: TURNS,
    ...{ tread: [0.7, 1.1], furthest: 0.75, mostUp: 2, down: [0.68, 0.45] },
    ...{ high: [0.22, 0.42], stamps: 0.9, paces: [0.8, 5], sets: [0.3, 0.12], round: 1.1 },
    ...{ step: { seconds: 0.28, off: 0.12, turn: 9 }, quickest: 0.1 },
  },
  muzzle: [0, 2.1, 0.4],
};

const BURSTER: Beast = {
  middle: [0, 0.45, 0],
  belly: 0.28,
  head: [0, 0.52, -0.5],
  part: [0, 0.42, 0.12],
  legs: [
    ...mirrored([
      [0.2, 0.42, -0.45],
      [0.44, 0.3, -0.55],
      [0.37, 0.02, -0.8],
    ]),
    ...mirrored([
      [0.25, 0.35, 0.3],
      [0.36, 0.24, 0.61],
      [0.36, 0.01, 0.58],
    ]),
  ],
  split: 0,
  hips: { from: 0, to: 0.12, thick: 0.1 },
  knees: 0.06,
  legOnly: (x, y, z) =>
    y < 0.25 || (z < -0.46 && Math.abs(x) > 0.26) || (z > 0.4 && y < 0.31 && Math.abs(x) > 0.2),
  shares: (_x, y, z) => ({
    head: step(-0.5, -0.64, z),
    part: step(0.38, 0.58, y) * step(-0.5, -0.36, z),
  }),
  build: {
    homes: [...both(0.4, 0.62), ...both(0.38, -0.5)],
    turns: TURNS,
    ...{ tread: [0.26, 0.42], furthest: 0.32, mostUp: 2, down: [0.65, 0.36] },
    ...{ high: [0.06, 0.13], stamps: 1, paces: [0.5, 4], sets: [0.25, 0.1], round: 0.5 },
    ...{ step: { seconds: 0.16, off: 0.07, turn: 9 }, quickest: 0.05 },
  },
};

export const BEASTS = { latcher: LATCHER, quillback: QUILLBACK, burster: BURSTER } as const;
export type Kind = keyof typeof BEASTS;

const [way, off, nearest] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/** How far from `a` towards `b` a point is, in metres. `nearest` is the closest place between them. */
function along(point: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  way.subVectors(b, a);
  const long = way.length();
  const t = off.subVectors(point, a).dot(way.divideScalar(long));
  nearest.copy(a).addScaledVector(way, Math.min(long, Math.max(0, t)));
  return t;
}

/** Adds the bones to the geometry. */
export function giveJoints(geometry: THREE.BufferGeometry, beast: Beast): void {
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  const point = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    carry(carriers, beast, point.fromBufferAttribute(at, i));
    carriers.finish(i);
  }
  carriers.attach(geometry);
}

function carry(carriers: Carriers, beast: Beast, point: THREE.Vector3): void {
  const { x, y, z } = point;
  const held = onLeg(carriers, beast, point);
  if (held === 1) return;
  const { head = 0, part = 0, tail = 0 } = beast.shares(x, y, z);
  const rest = 1 - held;
  carriers.add(BODY, rest * (1 - head - part - tail));
  carriers.add(HEAD, rest * head);
  carriers.add(PART, rest * part);
  // Each piece of the tail passes a point on to the next one.
  (beast.tail ?? []).forEach((_, k, all) => {
    const [from, next] = [all[k]?.[2] ?? 0, all[k + 1]?.[2]];
    const begun = k === 0 ? 1 : step(from - 0.07, from + 0.07, z);
    const over = next === undefined ? 0 : step(next - 0.07, next + 0.07, z);
    carriers.add(TAIL + k, rest * tail * (begun - over));
  });
}

/** Returns how much of the point hangs on a leg. */
function onLeg(carriers: Carriers, beast: Beast, point: THREE.Vector3): number {
  const { legs, split, hips, knees, legOnly } = beast;
  const leg = (point.z < split ? 0 : 2) + (point.x < 0 ? 0 : 1);
  const limb = legs[leg];
  if (!limb) return 0;
  const { root, middle, end } = limb;
  const out = along(point, root, middle);
  const near = step(hips.thick * 1.5, hips.thick, point.distanceTo(nearest));
  const sure = legOnly(point.x, point.y, point.z);
  const held = sure ? 1 : step(hips.from, hips.to, out) * near;
  if (held === 0) return 0;
  // Beyond the knee it is further along the shin than back along the thigh.
  const past = along(point, middle, end) + (out - root.distanceTo(middle));
  const shin = step(-knees, knees, past);
  const first = LEGS + 2 * leg;
  carriers.add(first + THIGH, held * (1 - shin));
  carriers.add(first + SHIN, held * shin);
  return held;
}
