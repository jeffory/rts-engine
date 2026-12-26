/**
 * What the drone is seen doing that carries the ammunition: it stands on four
 * short legs, walks, and sinks onto its belly when it shuts down.
 */

import * as THREE from "three";
import type { Actor, Situation } from "../figures.ts";
import { Carriers, hinge, type Spot, step, writeBones } from "../joints.ts";
import { incline, type Slope } from "../place.ts";

export const BODY = 0;
/** Front left, front right, back left and back right. */
const LEGS = [1, 2, 3, 4] as const;
export const FEET = [5, 6, 7, 8] as const;
export const BONES = 9;

/** Where the legs turn, in the model: metres, facing -z. */
const HIPS: readonly Spot[] = [
  [-0.47, 0.4, -0.36],
  [0.47, 0.4, -0.36],
  [-0.47, 0.4, 0.36],
  [0.47, 0.4, 0.36],
];
const [, HIP_M] = HIPS[0] as Spot;
/** Lower than the first and further out than the second there are only legs. */
const [HIGHEST_LEG_M, BELLY_WIDE_M] = [0.53, 0.345];
/** What is lower than this stays level with the ground. */
const FOOT_M = 0.105;

export interface Pose extends Slope {
  /** Rounds of its legs. */
  phase: number;
  /** How far its feet reach, from 0 for one that stands to 1. */
  reach: number;
  /** How far it has shut down, from 0 to 1. */
  down: number;
  /** To the right, in radians. */
  roll: number;
}

/** Metres that it goes in one round of its legs. */
const STRIDE_M = 1.15;
const LIFT_M = 0.1;
/** A round is shorter if it is slower than this, in metres per second. */
const FULL_SPEED = 2.4;
const [SETS_OFF, SHORTEST] = [0.25, 0.4];
/** Nothing is this fast. It was put somewhere else. */
const MOST_SPEED = 25;
/** How fast its feet come to rest below it, and how fast it tilts, per second. */
const [REACH_RATE, TILT_RATE] = [11, 11];
/** How far ahead and behind it feels the ground, in metres. */
const REACH_M = 0.45;
/** How far its feet slide from below it as it sinks. */
const SPLAY_M = 0.37;
const DOWN_SECONDS = 0.55;

export class Drone implements Actor<Pose> {
  readonly #id: number;
  #phase: number;
  #speed = 0;
  #reach = 0;
  #slope: Slope | undefined;

  constructor(id: number) {
    this.#id = id;
    this.#phase = id * 0.37;
  }

  get doing(): string {
    return this.#speed > SETS_OFF ? "walks" : "stands by";
  }

  /** It has nothing to fire. */
  fire(): void {}

  advance(moved: number, { ground }: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const speed = Math.abs(moved) / seconds;
    const known = speed < MOST_SPEED;
    this.#speed += ((known ? speed : 0) - this.#speed) * Math.min(1, seconds * 14);
    const goal = this.#speed > SETS_OFF ? Math.max(SHORTEST, this.#speed / FULL_SPEED) : 0;
    this.#reach += (Math.min(1, goal) - this.#reach) * Math.min(1, seconds * REACH_RATE);
    if (known) this.#phase += moved / (STRIDE_M * Math.max(SHORTEST, this.#reach));

    const slope = incline(ground, REACH_M);
    const now = this.#slope ?? slope;
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (slope.climb - now.climb) * part,
      bank: now.bank + (slope.bank - now.bank) * part,
    };
  }

  pose(): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    return { phase: this.#phase, reach: this.#reach, down: 0, roll: 0, climb, bank };
  }

  /** Nobody tells it what to do any more, or it was shot. */
  die({ ground }: Situation): (age: number) => Pose {
    const from = this.pose();
    // What is dead does not hang over an edge.
    const { climb, bank } = incline(ground, REACH_M, false);
    const roll = this.#id % 2 === 0 ? 0.07 : -0.07;
    return (age) => {
      const down = Math.min(1, age / DOWN_SECONDS) ** 2;
      return {
        phase: from.phase,
        reach: from.reach * (1 - down),
        down,
        roll: roll * step(0.7, 1, down),
        climb: from.climb + (climb - from.climb) * down,
        bank: from.bank + (bank - from.bank) * down,
      };
    };
  }
}

export const STILL_AFTER = DOWN_SECONDS;

/** Lets the legs carry what belongs to them. */
export function giveJoints(geometry: THREE.BufferGeometry): void {
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const leg = (z > 0 ? 2 : 0) + (x > 0 ? 1 : 0);
    const isLeg = y < HIGHEST_LEG_M && Math.abs(x) > BELLY_WIDE_M;
    const bone = y < FOOT_M ? FEET[leg] : LEGS[leg];
    carriers.add(isLeg ? (bone ?? BODY) : BODY, 1);
    carriers.finish(i);
  }
  carriers.attach(geometry);
}

/** Where a foot is, ahead of its place at rest and above the ground. */
function foot(leg: number, { phase, reach }: Pose): { ahead: number; up: number } {
  // Those across from each other go together.
  const own = phase + (leg === 0 || leg === 3 ? 0 : 0.5);
  const t = 2 * (own - Math.floor(own));
  const far = (reach * STRIDE_M) / 4;
  if (t < 1) return { ahead: far * (1 - 2 * t), up: 0 };
  return { ahead: far * (2 * (t - 1) - 1), up: reach * LIFT_M * Math.sin(Math.PI * (t - 1)) };
}

const bones = Array.from({ length: BONES }, () => new THREE.Matrix4());

/** Writes the bones for a pose. The feet stay level, and the legs reach for them. */
export function bend(out: Float32Array, offset: number, pose: Pose): void {
  const { down, roll } = pose;
  // On its belly the legs lie flat, with the hips just above the ground.
  const sinks = down * (HIP_M - Math.sqrt(HIP_M ** 2 - SPLAY_M ** 2));
  const body = (bones[BODY] as THREE.Matrix4).makeTranslation(0, -sinks, 0);
  hinge(body, [0, HIP_M, 0], 0, 0, roll);
  HIPS.forEach((hip, leg) => {
    const [x, , z] = hip;
    const { ahead, up } = foot(leg, pose);
    const far = ahead + (z < 0 ? 1 : -1) * SPLAY_M * down;
    const high = HIP_M - sinks - up;
    const turn = Math.atan2(far, high);
    const longer = Math.hypot(far, high) - HIP_M;
    const upper = (bones[LEGS[leg] ?? BODY] as THREE.Matrix4).makeTranslation(0, -sinks, 0);
    hinge(upper, [x, HIP_M, z], turn, 0, 0);
    upper.multiply(shift.makeTranslation(0, -longer, 0));
    (bones[FEET[leg] ?? BODY] as THREE.Matrix4).makeTranslation(0, up, -far);
  });
  writeBones(out, offset, bones);
}

const shift = new THREE.Matrix4();
