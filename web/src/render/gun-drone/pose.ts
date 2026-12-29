/** The shape of a gun drone at one moment, and the bones for it. */

import * as THREE from "three";
import { hinge, writeBones } from "../joints.ts";
import { BLADE, BLADES, BLUR, BONES, GUNS, HULL, JOINTS } from "./rig.ts";

/** Metres and radians. Leaning forward, turning right and rolling right are positive. */
export interface Pose {
  /** Of the middle of its ring, from the ground below it. */
  up: number;
  side: number;
  ahead: number;
  pitch: number;
  roll: number;
  /** Over its side, and around its own middle, for one that falls. */
  tumble: number;
  spin: number;
  /** Where both guns point against the hull: to the right, and down. */
  aside: number;
  down: number;
  /** How far each gun is thrown back, from 0 to 1. */
  kicks: readonly [left: number, right: number];
  /** How far the blades have turned, and whether they are so fast that one sees only a blur. */
  turned: number;
  blurred: boolean;
}

const KICK_M = 0.06;
/** What is shrunk to this is not drawn. */
const NOTHING = 1e-4;

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());
const [hull, blades, blur] = [HULL, BLADES, BLUR].map((bone) => bones[bone]) as [
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
];
const change = new THREE.Matrix4();

type Held = Pick<Pose, "pitch" | "roll" | "tumble" | "spin">;

/** How the hull is turned, about the middle of its ring. */
export function turnedBy(out: THREE.Matrix4, { pitch, roll, tumble, spin }: Held): THREE.Matrix4 {
  hinge(out.identity(), [0, 0, 0], pitch, 0, roll);
  hinge(out, [0, 0, 0], 0, 0, tumble);
  hinge(out, [0, 0, 0], 0, spin, 0);
  return out;
}

/** Puts the hull where it is. */
export function hullOf(out: THREE.Matrix4, p: Pose): THREE.Matrix4 {
  return turnedBy(out, p).setPosition(p.side, p.up, -p.ahead);
}

/** Writes the bones into an array, from some index on. */
export function bend(out: Float32Array, offset: number, p: Pose): void {
  hullOf(hull, p);
  JOINTS.forEach((joint, i) => {
    const gun = bones[GUNS + i] as THREE.Matrix4;
    hinge(gun.copy(hull), joint, p.down, p.aside, 0);
    gun.multiply(change.makeTranslation(0, 0, KICK_M * (p.kicks[i] ?? 0)));
  });
  hinge(blades.copy(hull), [0, BLADE.high, 0], 0, p.turned, 0);
  blur.copy(blades);
  (p.blurred ? blades : blur).multiply(change.makeScale(NOTHING, NOTHING, NOTHING));
  writeBones(out, offset, bones);
}
