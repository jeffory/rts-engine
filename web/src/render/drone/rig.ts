/**
 * Takes the ammunition drone apart: a chest, one half of its lid, and four legs
 * of three pieces each. The model is made of loose pieces, so nothing bends.
 */

import * as THREE from "three";
import { Carriers, piecesOf, type Spot } from "../joints.ts";

/** Each leg has three bones, the first of them at `LEGS`. */
export const [BODY, LID, LEGS] = [0, 1, 2];
/** The drum that turns about the axle, what slides out of it, and what stands on the ground. */
export const [HIP, SHIN, FOOT] = [0, 1, 2];
export const BONES = LEGS + 4 * 3;

/** Measured on the model, in metres. It faces -z, and this is the middle between its legs. */
const MIDDLE_Z = 0.029;
/** How far the feet stand to the side of the middle, and ahead of it or behind. */
const [ASIDE_M, AHEAD_M] = [0.398, 0.405];
export const AXLE_M = 0.344;
export const ANKLE_M = 0.1;
/** From one to the other while it stands. */
export const LEG_M = AXLE_M - ANKLE_M;
/** The underside of the chest. */
export const BELLY_M = 0.273;
/** What the right half of the lid turns about. */
export const LID_HINGE: Spot = [0.395, 0.875, 0];

/** Where the feet belong: front left, front right, hind left, hind right. */
export const HOMES: readonly { readonly right: number; readonly ahead: number }[] = [
  { right: -ASIDE_M, ahead: AHEAD_M },
  { right: ASIDE_M, ahead: AHEAD_M },
  { right: -ASIDE_M, ahead: -AHEAD_M },
  { right: ASIDE_M, ahead: -AHEAD_M },
];

/** Puts it over the origin, and gives every piece to a bone. */
export function giveParts(geometry: THREE.BufferGeometry): void {
  geometry.translate(0, 0, -MIDDLE_Z);
  const at = geometry.getAttribute("position");
  const pieces = piecesOf(at, Array.from(geometry.getIndex()?.array ?? []));
  const boxes = new Map<number, THREE.Box3>();
  const point = new THREE.Vector3();
  pieces.forEach((piece, i) => {
    const box = boxes.get(piece) ?? new THREE.Box3();
    boxes.set(piece, box.expandByPoint(point.fromBufferAttribute(at, i)));
  });
  const bones = new Map([...boxes].map(([piece, box]) => [piece, boneOf(box)]));
  const carriers = new Carriers(at.count);
  pieces.forEach((piece, i) => {
    carriers.add(bones.get(piece) ?? BODY, 1);
    carriers.finish(i);
  });
  carriers.attach(geometry);
}

function boneOf(box: THREE.Box3): number {
  const { x, y, z } = box.getCenter(new THREE.Vector3());
  if (box.min.y > 0.86) return x > 0 ? LID : BODY;
  const isLeg = Math.abs(x) > 0.3 && box.max.y < 0.46 && Math.abs(Math.abs(z) - AHEAD_M) < 0.1;
  if (!isLeg) return BODY;
  const leg = (z < 0 ? 0 : 2) + (x < 0 ? 0 : 1);
  const part = box.max.y > AXLE_M ? HIP : y < ANKLE_M + 0.02 ? FOOT : SHIN;
  return LEGS + 3 * leg + part;
}
