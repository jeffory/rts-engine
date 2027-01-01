/** The shape of one of these creatures at one moment, and the bones for it. */

import * as THREE from "three";
import type { Foot } from "../gait.ts";
import { hinge, type Spot, writeBones } from "../joints.ts";
import { tilt } from "../place.ts";
import { reach } from "../two-bones.ts";
import { type Beast, BODY, BONES, HEAD, LEGS, PART, SHIN, TAIL, TAIL_BONES, THIGH } from "./rig.ts";

/** How much further a piece of the tail is raised and turned to the right than the one before. */
interface Bend {
  up: number;
  aside: number;
}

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
  /** Its head: down, and to the right. */
  nod: number;
  look: number;
  /** Its quills or its sack: how far forward and to the right that leans, and how large it is. */
  lean: number;
  sway: number;
  swell: number;
  tail: readonly Bend[];
  /** Front left, front right, hind left, hind right. */
  feet: readonly Foot[];
}

export type Ground = (right: number, ahead: number) => number;

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const boneAt = (index: number) => bones[index] as THREE.Matrix4;
const [body, head, part] = [boneAt(BODY), boneAt(HEAD), boneAt(PART)];
const slide = new THREE.Matrix4();
const [to, bulge, size] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const back = ([x, y, z]: Spot) => slide.makeTranslation(-x, -y, -z);

/** Writes the bones into an array, from some index on. `ground` is its height around the middle. */
export function bend(
  out: Float32Array,
  offset: number,
  p: Pose,
  { beast, ground }: { beast: Beast; ground: Ground },
): void {
  const [x, y, z] = beast.middle;
  tilt(body, p, 0, x + p.side, y + p.up - z * p.climb, z - p.ahead);
  hinge(body, [0, 0, 0], p.pitch, p.yaw, p.roll);
  body.multiply(back(beast.middle));
  hinge(head.copy(body), beast.head, p.nod, p.look, 0);
  hinge(part.copy(body), beast.part, p.lean, 0, p.sway);
  part.multiply(slide.makeTranslation(...beast.part));
  part.scale(size.setScalar(p.swell)).multiply(back(beast.part));
  for (let k = 0; k < TAIL_BONES; k++) {
    const [piece, joint] = [
      boneAt(TAIL + k).copy(boneAt(k === 0 ? BODY : TAIL + k - 1)),
      beast.tail?.[k],
    ];
    const { up, aside } = p.tail[k] ?? { up: 0, aside: 0 };
    // It points backwards, so it rises as it leans forward.
    if (joint) hinge(piece, joint, up, -aside, 0);
  }
  p.feet.forEach(({ right, ahead, lift }, leg) => {
    const limb = beast.legs[leg];
    if (!limb) return;
    to.set(right, ground(right, ahead) + lift, -ahead);
    bulge.copy(limb.bow).transformDirection(body);
    const first = LEGS + 2 * leg;
    reach(limb, body, to, bulge, boneAt(first + THIGH), boneAt(first + SHIN));
  });
  writeBones(out, offset, bones);
}
