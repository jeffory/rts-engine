/**
 * Gives the delver joints: a long body of rings that bends in four places, a
 * hood in front of it, two arms that end in shovels, and four short legs. It
 * comes as one closed surface, so this decides for every point which bones
 * carry it.
 */

import * as THREE from "three";
import { Carriers, type Spot, step } from "../joints.ts";
import { type TwoBones, twoBones } from "../two-bones.ts";

/** From the front to the back. The hind legs hang on the rear, and the others on the trunk. */
export const [HEAD, CHEST, TRUNK, REAR, TAIL] = [0, 1, 2, 3, 4];
/** The first bone of each arm, left and right. */
export const ARMS = [5, 8] as const;
export const [UPPER, LOWER, SHOVEL] = [0, 1, 2];
/** Each leg has three bones, the first of them at `LEGS`. */
export const [LEGS, LEG_PARTS] = [11, 3];
export const [THIGH, SHIN, FOOT] = [0, 1, 2];
export const BONES = LEGS + 4 * LEG_PARTS;

/** All of these are measured on the model, in metres. It faces -z. */
export const MIDDLE: Spot = [0, 0.9, 0.2];
export const NECK: Spot = [0, 1.25, -1.28];
/** Where the chest, the rear and the tail bend against what comes before them. */
export const WAIST: Spot = [0, 1, -0.62];
export const LOINS: Spot = [0, 0.86, 0.85];
export const RUMP: Spot = [0, 0.7, 1.85];

/** The right one: shoulder, elbow and wrist. */
const ARM: readonly [Spot, Spot, Spot] = [
  [0.42, 1.06, -1.18],
  [0.79, 0.74, -1.2],
  [0.9, 0.66, -1.72],
];
type Leg = readonly [Spot, Spot, Spot];
/** Hip, knee and ankle. No two in front were made alike. */
const JOINTS: readonly [Leg, Leg, Leg, Leg] = [
  [
    [-0.46, 0.76, -0.13],
    [-0.83, 0.68, -0.12],
    [-0.93, 0.36, -0.2],
  ],
  [
    [0.46, 0.78, -0.13],
    [0.68, 0.59, -0.41],
    [0.78, 0.24, -0.55],
  ],
  [
    [-0.52, 0.63, 1.55],
    [-0.92, 0.59, 1.61],
    [-1.08, 0.3, 1.58],
  ],
  [
    [0.52, 0.63, 1.55],
    [0.92, 0.59, 1.61],
    [1.08, 0.3, 1.58],
  ],
];
/** The middles of the soles in the same order, each as high as it is over the ground there. */
export const SOLES: readonly Spot[] = [
  [-0.98, 0.135, -0.32],
  [0.87, 0, -0.66],
  [-1.17, 0.02, 1.49],
  [1.17, 0.02, 1.49],
];

export const ARM_BONES: readonly [TwoBones, TwoBones] = [twoBones(ARM, -1), twoBones(ARM, 1)];
/** Front left, front right, hind left, hind right. */
export const LEG_BONES: readonly TwoBones[] = JOINTS.map((leg) => twoBones(leg, 1));

type Home = { readonly right: number; readonly ahead: number };
const both = (right: number, ahead: number): [Home, Home] => [
  { right: -right, ahead },
  { right, ahead },
];
/** Where its feet belong, in the same order. */
export const HOMES: readonly Home[] = [...both(0.93, 0.42), ...both(1.1, -1.5)];

/** The right wrist while the shovel lies on the ground in front of it, and how high that is. */
export const WRIST = { aside: ARM[2][0], ahead: -ARM[2][2], high: ARM[2][1] } as const;
/** The middle of the right shovel, from its wrist. */
export const BLADE: Spot = [0.1, -0.4, -0.45];

/** Adds the bones to the geometry. */
export function giveJoints(geometry: THREE.BufferGeometry): void {
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  const point = new THREE.Vector3();
  for (let i = 0; i < at.count; i++) {
    carry(carriers, point.fromBufferAttribute(at, i));
    carriers.finish(i);
  }
  carriers.attach(geometry);
}

const [way, off, nearest] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/** How far along from `a` to `b` a point is, from 0 to 1. `nearest` is that place. */
function along(point: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  way.subVectors(b, a);
  const t = off.subVectors(point, a).dot(way) / way.lengthSq();
  nearest.copy(a).addScaledVector(way, Math.min(1, Math.max(0, t)));
  return t;
}

function carry(carriers: Carriers, point: THREE.Vector3): void {
  const held = onArm(carriers, point) || onLeg(carriers, point);
  if (held < 1) onBody(carriers, point.z, point.y, 1 - held);
}

/** Below the hood and beside the chest. Returns how much of the point an arm carries. */
function onArm(carriers: Carriers, point: THREE.Vector3): number {
  const { x, y, z } = point;
  const out = Math.abs(x);
  if (z > -0.98 || y > 1.24) return 0;
  // Between the arms are the jaws, which reach down to 1 metre.
  if (z < -1.36 && y > 0.93) return 0;
  const side = x < 0 ? 0 : 1;
  const { root, middle } = ARM_BONES[side];
  const t = along(point, root, middle);
  const near = step(0.36, 0.24, point.distanceTo(nearest));
  const held = z < -1.36 || out > 0.68 ? 1 : step(0.34, 0.6, out) * near * step(-0.3, 0.3, t);
  const lower = Math.max(step(-1.24, -1.4, z), step(0.86, 1.1, t));
  const shovel = step(-1.7, -1.77, z);
  const first = ARMS[side];
  carriers.add(first + UPPER, held * (1 - lower));
  carriers.add(first + LOWER, held * lower * (1 - shovel));
  carriers.add(first + SHOVEL, held * lower * shovel);
  return held;
}

/** The same for a leg. They come out of deep sockets. */
function onLeg(carriers: Carriers, point: THREE.Vector3): number {
  const { x, y, z } = point;
  const [out, front] = [Math.abs(x), z < 0.7];
  if (out < 0.46 || y > 0.9 || (front ? z < -0.9 || z > 0.08 : z < 1.28 || z > 1.82)) return 0;
  const leg = (front ? 0 : 2) + (x < 0 ? 0 : 1);
  const [{ root, middle, end }, sole] = [LEG_BONES[leg] as TwoBones, SOLES[leg] as Spot];
  const t = along(point, root, middle);
  const near = step(0.3, 0.2, point.distanceTo(nearest));
  // The belly comes down lower between the hind legs than their knees are.
  const free = front ? y < 0.38 || out > 0.66 : out > 0.68;
  const held = free ? 1 : step(0.05, 0.6, t) * near;
  if (held === 0) return 0;
  const shin = Math.max(step(0.8, 1.05, t), step(middle.y - 0.1, middle.y - 0.2, y));
  const top = end.y + 0.04;
  const foot = step(top, Math.max(sole[1] + 0.15, top - 0.08), y);
  const first = LEGS + LEG_PARTS * leg;
  carriers.add(first + THIGH, held * (1 - shin));
  carriers.add(first + SHIN, held * shin * (1 - foot));
  carriers.add(first + FOOT, held * shin * foot);
  return held;
}

/** The rings go over from one part to the next within some of them. */
function onBody(carriers: Carriers, z: number, y: number, rest: number): void {
  // The hood leans back over the first ring.
  const head = step(-1.24, -1.42, z - 0.35 * Math.max(0, y - 1.45));
  const chest = step(-0.3, -0.92, z);
  const rear = step(0.5, 1.2, z);
  const tail = step(1.66, 2.05, z);
  carriers.add(HEAD, rest * head);
  carriers.add(CHEST, rest * chest * (1 - head));
  carriers.add(TRUNK, rest * (1 - chest) * (1 - rear));
  carriers.add(REAR, rest * rear * (1 - tail));
  carriers.add(TAIL, rest * tail);
}
