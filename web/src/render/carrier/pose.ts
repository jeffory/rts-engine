/** The shape of a brood carrier at one moment, and the bones for it. */

import * as THREE from "three";
import type { Foot } from "../gait.ts";
import { hinge, writeBones } from "../joints.ts";
import { tilt } from "../place.ts";
import { reach } from "../two-bones.ts";
import {
  BODY,
  BONES,
  FOOT,
  HAUNCH,
  HOMES,
  HOOD,
  LEG_BONES,
  LEG_PARTS,
  LEGS,
  LOWER,
  MIDDLE,
  NECK,
  SAC,
  SEAT,
  UPPER,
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
  /** It is so much higher than it was made, as a share, and gets slimmer by that. */
  sac: { high: number; pitch: number; roll: number };
  nod: number;
  look: number;
  /** Front left, front right, hind left, hind right. */
  feet: readonly Foot[];
}

export type Ground = (right: number, ahead: number) => number;

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const boneAt = (index: number) => bones[index] as THREE.Matrix4;
const [body, sac, hood] = [boneAt(BODY), boneAt(SAC), boneAt(HOOD)];
const [slide, inBody] = [new THREE.Matrix4(), new THREE.Matrix4()];
const v = () => new THREE.Vector3();
const [to, off, rest, wanted, bulge, size] = [v(), v(), v(), v(), v(), v()];
const turned = new THREE.Quaternion();
/** It stands on so much of a foot to each side, and tilts it no further than this. */
const [SOLE_M, MOST_TILT] = [0.3, 0.7];
/** How much of the way of a foot its haunch goes along, to the side and upwards. */
const [SWINGS, RISES] = [0.5, 0.62];
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

/** Writes the bones into an array, from some index on. `ground` is its height around the middle. */
export function bend(out: Float32Array, offset: number, p: Pose, ground: Ground): void {
  const [x, y, z] = MIDDLE;
  tilt(body, p, 0, x + p.side, y + p.up - z * p.climb, z - p.ahead);
  hinge(body, [0, 0, 0], p.pitch, 0, p.roll);
  body.multiply(slide.makeTranslation(-x, -y, -z));
  hinge(hood.copy(body), NECK, p.nod, p.look, 0);
  const [high, wide] = [1 + p.sac.high, 1 / Math.sqrt(1 + p.sac.high)];
  hinge(sac.copy(body), SEAT, p.sac.pitch, 0, p.sac.roll);
  sac.multiply(slide.makeTranslation(...SEAT)).scale(size.set(wide, high, wide));
  sac.multiply(slide.makeTranslation(-SEAT[0], -SEAT[1], -SEAT[2]));
  inBody.copy(body).invert();
  p.feet.forEach((foot, leg) => {
    bendLeg(leg, foot, ground);
  });
  writeBones(out, offset, bones);
}

/** A foot is flat on the ground, the haunch turns towards it, and the pillar does the rest. */
function bendLeg(leg: number, { right, ahead, lift, turn }: Foot, ground: Ground): void {
  const [home, bone] = [HOMES[leg], LEG_BONES[leg]];
  if (!home || !bone) return;
  const { hip, pillar } = bone;
  const [haunch, upper, lower, foot] = [HAUNCH, UPPER, LOWER, FOOT].map((part) =>
    boneAt(LEGS + LEG_PARTS * leg + part),
  ) as [THREE.Matrix4, THREE.Matrix4, THREE.Matrix4, THREE.Matrix4];
  const over = (r: number, a: number) =>
    limit(MOST_TILT, (ground(right + r, ahead + a) - ground(right - r, ahead - a)) / (2 * SOLE_M));
  const slope = { climb: over(0, SOLE_M), bank: over(SOLE_M, 0) };
  tilt(foot, slope, turn, right, ground(right, ahead) + lift, -ahead);
  foot.multiply(slide.makeTranslation(-home.right, 0, home.ahead));

  to.copy(pillar.end).applyMatrix4(foot);
  off.copy(to).applyMatrix4(inBody).sub(pillar.end);
  off.set(SWINGS * off.x, RISES * off.y, SWINGS * off.z);
  wanted.copy(bone.haunch).add(off).normalize();
  turned.setFromUnitVectors(rest.copy(bone.haunch).normalize(), wanted);
  haunch.copy(body).multiply(slide.makeTranslation(hip));
  haunch.multiply(slide.makeRotationFromQuaternion(turned));
  haunch.multiply(slide.makeTranslation(-hip.x, -hip.y, -hip.z));

  bulge.copy(pillar.bow).transformDirection(body);
  if (reach(pillar, haunch, to, bulge, upper, lower) < 1e-3) return;
  // The leg is not that long, and takes the foot along.
  off.copy(pillar.end).applyMatrix4(lower).sub(to);
  foot.premultiply(slide.makeTranslation(off));
}
