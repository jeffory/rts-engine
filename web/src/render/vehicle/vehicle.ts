/** What one vehicle is seen doing with its turret and its wheels. */

import * as THREE from "three";
import type { Actor, Situation, Struck } from "../figures.ts";
import { hinge, writeBones } from "../joints.ts";
import { ARM, bonesIn, DRUM, GUN, HULL, type Rig, TURRET, WHEELS } from "./rig.ts";

export interface Pose {
  /** How far the turret is turned to the right of the hull, in radians. */
  turret: number;
  /** How far the gun is thrown back, from 0 to 1. */
  recoil: number;
  /** Metres that the wheels have rolled ahead. */
  rolled: number;
  /** How sharply it turns to the right, in radians for each metre ahead. */
  curve: number;
  /** For one with an arm: how far it is at work, from 0 to 1, and how far its drum has turned. */
  cuts?: number;
  spun?: number;
}

const BACK_SECONDS = 0.05;
const FORWARD_SECONDS = 0.55;

/** How far back a gun is some time after its shot, from 0 to 1. */
export function recoil(seconds: number): number {
  if (seconds < BACK_SECONDS) return seconds / BACK_SECONDS;
  const left = Math.max(0, 1 - (seconds - BACK_SECONDS) / FORWARD_SECONDS);
  return left * left;
}

/** The drum goes on for so long after a blow, and the next one comes before that. */
const CUTS_SECONDS = 1.7;
/** How long it takes to get going, and how fast it turns then, in radians per second. */
const [STARTS_SECONDS, DRUM_RATE] = [0.35, 11];
/** How far the arm goes down and to the sides while it cuts, in radians. */
const [BITES, SWEEPS] = [0.13, 0.17];

/** Slower than this, in metres per second, nobody can tell which way it curves. */
const CREEPS = 0.2;
/** How fast the front wheels follow the curve, for each second. */
const STEERS = 7;
/** Tyres would go through the hull if they turned further, in radians. */
const MOST_STEER = 0.42;

export class Vehicle implements Actor<Pose> {
  #turret = 0;
  #rolled = 0;
  #curve = 0;
  #heading: number | undefined;
  #sinceShot = Number.POSITIVE_INFINITY;
  #sinceBlow = Number.POSITIVE_INFINITY;
  #cuts = 0;
  #spun = 0;
  readonly #hasArm: boolean;

  constructor(hasArm = false) {
    this.#hasArm = hasArm;
  }

  get doing(): string {
    if (this.#sinceBlow < CUTS_SECONDS) return "cuts";
    return this.#sinceShot < BACK_SECONDS + FORWARD_SECONDS ? "fires" : "stands by";
  }

  fire(_bearing = 0, struck?: Struck): void {
    if (struck) this.#sinceBlow = 0;
    else this.#sinceShot = 0;
  }

  advance(moved: number, { heading, aim }: Situation, seconds: number): void {
    this.#turret = aim - heading;
    this.#sinceShot += seconds;
    this.#rolled += moved;
    const change = (this.#sinceBlow < CUTS_SECONDS ? seconds : -seconds) / STARTS_SECONDS;
    this.#sinceBlow += seconds;
    this.#cuts = Math.min(1, Math.max(0, this.#cuts + change));
    this.#spun += this.#cuts * DRUM_RATE * seconds;
    if (Math.abs(moved) > CREEPS * seconds) {
      const turned = Math.sin(heading - (this.#heading ?? heading));
      this.#curve += (turned / moved - this.#curve) * Math.min(1, STEERS * seconds);
    }
    this.#heading = heading;
  }

  pose(): Pose {
    return {
      turret: this.#turret,
      recoil: recoil(this.#sinceShot),
      rolled: this.#rolled,
      curve: this.#curve,
      ...(this.#hasArm && { cuts: this.#cuts, spun: this.#spun }),
    };
  }

  /** The wreck keeps its turret and its wheels the way they were. */
  die(): () => Pose {
    const pose = { ...this.pose(), recoil: 0 };
    return () => pose;
  }
}

const bones = Array.from({ length: WHEELS + 6 }, () => new THREE.Matrix4());
const [hull, turret, gun, arm, drum] = [HULL, TURRET, GUN, ARM, DRUM].map(
  (bone) => bones[bone] as THREE.Matrix4,
) as [THREE.Matrix4, THREE.Matrix4, THREE.Matrix4, THREE.Matrix4, THREE.Matrix4];
const back = new THREE.Matrix4();

/** Writes the bones for a pose. */
export function bend(out: Float32Array, offset: number, rig: Rig | undefined, pose: Pose): void {
  hull.identity();
  turret.identity();
  gun.identity();
  arm.identity();
  drum.identity();
  if (rig) {
    hinge(turret, rig.ring, 0, pose.turret, 0);
    gun.copy(turret).multiply(back.makeTranslation(0, 0, rig.kick * pose.recoil));
    if (rig.arm) {
      const { cuts = 0, spun = 0 } = pose;
      // From side to side a few times slower than the drum turns.
      hinge(arm, rig.arm.joint, BITES * cuts, SWEEPS * cuts * Math.sin(spun / 5), 0);
      hinge(drum.copy(arm), rig.arm.drum, spun, 0, 0);
    }
    // It turns about a point beside the wheels that do not steer.
    const rear = rig.wheels.find(({ steers }) => !steers)?.middle[2] ?? 0;
    rig.wheels.forEach(({ middle, radius, steers }, i) => {
      const angle = Math.atan(pose.curve * (rear - middle[2]));
      const steer = steers ? Math.min(MOST_STEER, Math.max(-MOST_STEER, angle)) : 0;
      hinge(
        (bones[WHEELS + i] as THREE.Matrix4).identity(),
        middle,
        pose.rolled / radius,
        steer,
        0,
      );
    });
  }
  writeBones(out, offset, bones.slice(0, bonesIn(rig)));
}
