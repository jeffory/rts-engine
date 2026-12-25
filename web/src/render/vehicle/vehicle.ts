/** What one vehicle is seen doing with its turret. */

import * as THREE from "three";
import type { Actor, Situation } from "../figures.ts";
import { hinge, writeBones } from "../joints.ts";
import { GUN, HULL, type Rig, TURRET } from "./rig.ts";

export interface Pose {
  /** How far the turret is turned to the right of the hull, in radians. */
  turret: number;
  /** How far the gun is thrown back, from 0 to 1. */
  recoil: number;
}

const BACK_SECONDS = 0.05;
const FORWARD_SECONDS = 0.55;

/** How far back a gun is some time after its shot, from 0 to 1. */
export function recoil(seconds: number): number {
  if (seconds < BACK_SECONDS) return seconds / BACK_SECONDS;
  const left = Math.max(0, 1 - (seconds - BACK_SECONDS) / FORWARD_SECONDS);
  return left * left;
}

export class Vehicle implements Actor<Pose> {
  #turret = 0;
  #sinceShot = Number.POSITIVE_INFINITY;

  get doing(): string {
    return this.#sinceShot < BACK_SECONDS + FORWARD_SECONDS ? "fires" : "stands by";
  }

  fire(): void {
    this.#sinceShot = 0;
  }

  advance(_moved: number, { heading, aim }: Situation, seconds: number): void {
    this.#turret = aim - heading;
    this.#sinceShot += seconds;
  }

  pose(): Pose {
    return { turret: this.#turret, recoil: recoil(this.#sinceShot) };
  }

  /** The wreck keeps its turret the way it was. */
  die(): () => Pose {
    const pose = { turret: this.#turret, recoil: 0 };
    return () => pose;
  }
}

const bones = Array.from({ length: 3 }, () => new THREE.Matrix4());
const [hull, turret, gun] = [bones[HULL], bones[TURRET], bones[GUN]] as [
  THREE.Matrix4,
  THREE.Matrix4,
  THREE.Matrix4,
];
const back = new THREE.Matrix4();

/** Writes the bones for a pose. */
export function bend(out: Float32Array, offset: number, rig: Rig | undefined, pose: Pose): void {
  hull.identity();
  turret.identity();
  gun.identity();
  if (rig) {
    hinge(turret, rig.ring, 0, pose.turret, 0);
    gun.copy(turret).multiply(back.makeTranslation(0, 0, rig.kick * pose.recoil));
  }
  writeBones(out, offset, bones);
}
