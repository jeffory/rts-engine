/**
 * Gives the slinger joints: a body, a long tail of ten pieces with the lance at
 * its end, and four legs that end in a point. It comes as one closed surface, so
 * this decides for every point which bones carry it.
 */

import * as THREE from "three";
import { Carriers, type Spot, step } from "../joints.ts";
import { type TwoBones, twoBones } from "../two-bones.ts";

/** The last piece of the tail has the fork at its end. */
export const [BODY, TAIL, TAIL_BONES] = [0, 1, 10];
export const LANCE = TAIL + TAIL_BONES;
/** Each leg has two bones, the first of them at `LEGS`. */
export const LEGS = LANCE + 1;
export const [THIGH, SPIKE] = [0, 1];
export const BONES = LEGS + 4 * 2;

/** The model is put over the middle of its feet first. After that, all of this is measured on it. */
const MIDDLE_OFF: Spot = [0.08, 0, 0.14];
/** In metres. It faces -z. */
export const MIDDLE: Spot = [0, 1.84, 0];

/** From where the tail leaves the body up to its fork. It comes over the left side. */
export const LINE: readonly Spot[] = [
  [0.07, 2.13, 0.57],
  [0.17, 2.24, 0.94],
  [0.36, 2.77, 1.56],
  [0.45, 3.35, 1.94],
  [0.32, 3.94, 2.07],
  [-0.03, 4.51, 1.81],
  [-0.41, 4.74, 1.2],
  [-0.67, 4.59, 0.57],
  [-0.92, 4.11, -0.15],
  [-1, 3.59, -0.63],
  [-1.03, 3.14, -1],
];
/** The lance: where it sits in the fork, and its tip. */
export const SEAT: Spot = [-1.05, 3.04, -1.09];
export const TIP: Spot = [-1.16, 1.38, -2.43];
export const LANCE_M = Math.hypot(...SEAT.map((v, axis) => v - (TIP[axis] ?? 0)));

type Leg = readonly [Spot, Spot, Spot];
/** Hip, knee and the point it stands on. No two of them were made alike. */
const JOINTS: readonly [Leg, Leg, Leg, Leg] = [
  [
    [-0.37, 1.73, -0.52],
    [-0.66, 1.07, -0.87],
    [-1, 0, -1.28],
  ],
  [
    [0.4, 1.73, -0.52],
    [0.79, 1.07, -0.79],
    [1.2, 0, -1.14],
  ],
  [
    [-0.37, 1.73, 0.48],
    [-0.87, 1.07, 0.72],
    [-1.36, 0.03, 1.12],
  ],
  [
    [0.4, 1.73, 0.48],
    [0.81, 1.07, 0.9],
    [1.07, 0.03, 1.33],
  ],
];
/** Front left, front right, hind left, hind right. */
export const LEG_BONES: readonly TwoBones[] = JOINTS.map((leg) => twoBones(leg, 1));

type Home = { readonly right: number; readonly ahead: number };
const both = (right: number, ahead: number): [Home, Home] => [
  { right: -right, ahead },
  { right, ahead },
];
/** Where its feet belong, in the same order. */
export const HOMES: readonly Home[] = [...both(1.06, 1.09), ...both(1.09, -1.09)];

/** From the game camera its limbs would be too thin to see, so they get thicker by this. */
const [TAIL_THICK, LANCE_THICK, LEG_THICK] = [1.35, 1.7, 1.35];

/** Puts it over its feet, and adds the bones to the geometry. */
export function giveJoints(geometry: THREE.BufferGeometry): void {
  geometry.translate(-MIDDLE_OFF[0], -MIDDLE_OFF[1], -MIDDLE_OFF[2]);
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  const point = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    point.fromBufferAttribute(at, i);
    carry(carriers, point);
    carriers.finish(i);
    at.setXYZ(i, point.x, point.y, point.z);
  }
  carriers.attach(geometry);
}

const vector = (spot: Spot) => new THREE.Vector3(...spot);
const line = LINE.map(vector);
const [seat, tip] = [vector(SEAT), vector(TIP)];
const [way, off, nearest] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/** How far along from `a` to `b` a point is, from 0 to 1. `nearest` is that place. */
function along(point: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  way.subVectors(b, a);
  const t = off.subVectors(point, a).dot(way) / way.lengthSq();
  nearest.copy(a).addScaledVector(way, Math.min(1, Math.max(0, t)));
  return t;
}

/** Moves a point away from the line that it is close to. */
const thicken = (point: THREE.Vector3, by: number, share = 1) =>
  point.lerpVectors(nearest, point, 1 + (by - 1) * share);

function carry(carriers: Carriers, point: THREE.Vector3): void {
  if (onLance(point)) {
    carriers.add(LANCE, 1);
    return;
  }
  if (point.y < 1.9 && onLeg(carriers, point)) return;
  onTail(carriers, point);
}

/** The prongs of the fork are on both sides of it, and as close to its tip as to its seat. */
function onLance(point: THREE.Vector3): boolean {
  if (point.z > -0.99 || point.y > 3.16) return false;
  const t = along(point, seat, tip);
  if (t < -0.04 || point.distanceTo(nearest) > 0.132) return false;
  thicken(point, LANCE_THICK, step(0, 0.12, t));
  return true;
}

function onLeg(carriers: Carriers, point: THREE.Vector3): boolean {
  const leg = (point.z < 0.11 ? 0 : 2) + (point.x < 0.02 ? 0 : 1);
  const [hip, knee, foot] = (JOINTS[leg] ?? JOINTS[0]).map(vector) as [
    THREE.Vector3,
    THREE.Vector3,
    THREE.Vector3,
  ];
  // Everything out there is bone, also the spur that sticks up over the knee.
  way.subVectors(knee, hip).setY(0).normalize();
  const out = off.subVectors(point, knee).dot(way);
  const spike = Math.max(step(0, 0.08, out), step(0.99, 0.9, point.y));
  const t = along(point, hip, knee);
  const held = point.y < 1.32 ? 1 : step(0, 0.4, t) * step(0.3, 0.18, point.distanceTo(nearest));
  if (held === 0) return false;
  const first = LEGS + 2 * leg;
  carriers.add(BODY, 1 - held);
  carriers.add(first + THIGH, held * (1 - spike));
  carriers.add(first + SPIKE, held * spike);
  if (point.y < 1.03) along(point, knee, foot);
  thicken(point, LEG_THICK, held * step(0, 0.3, point.y));
  return true;
}

function onTail(carriers: Carriers, point: THREE.Vector3): void {
  let [best, least] = [0, Number.POSITIVE_INFINITY];
  for (let k = 0; k < TAIL_BONES; k++) {
    const t = along(point, line[k] as THREE.Vector3, line[k + 1] as THREE.Vector3);
    const far = point.distanceTo(nearest);
    if (far < least) [best, least] = [k + Math.min(1, Math.max(0, t)), far];
  }
  // The body goes on for a while below the first piece.
  const held =
    point.z < 0.35 && point.y < 2.5 ? 0 : step(0.41, 0.71, point.z + 4 * step(2.3, 2.6, point.y));
  carriers.add(BODY, 1 - held);
  if (held === 0) return;
  // Half of each piece belongs to the one next to it as well, or it would have edges.
  const [k, t] = [Math.min(TAIL_BONES - 1, Math.floor(best)), best % 1];
  const [before, after] = [Math.max(0, 0.5 - t), Math.max(0, t - 0.5)];
  carriers.add(k === 0 ? BODY : TAIL + k - 1, held * before);
  carriers.add(TAIL + k, held * (1 - before - (k === TAIL_BONES - 1 ? 0 : after)));
  if (k < TAIL_BONES - 1) carriers.add(TAIL + k + 1, held * after);
  along(point, line[k] as THREE.Vector3, line[k + 1] as THREE.Vector3);
  thicken(point, TAIL_THICK, held * step(0.5, 2, best) * step(10, 9.2, best));
}
