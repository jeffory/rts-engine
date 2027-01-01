/** What one vehicle is seen doing with its turret and its wheels. */

import * as THREE from "three";
import type { Actor, Situation, Struck } from "../figures.ts";
import { hinge, type Spot, step, writeBones } from "../joints.ts";
import {
  ARM,
  type Arm,
  bonesIn,
  DRUM,
  GUN,
  HULL,
  legsFrom,
  linkOf,
  type Rig,
  runsFrom,
  type Tracks,
  TURRET,
  WHEELS,
} from "./rig.ts";

export interface Pose {
  /** How far the turret is turned to the right of the hull, in radians. */
  turret: number;
  /** How far the gun is thrown back, from 0 to 1. */
  recoil: number;
  /** Metres that the wheels have rolled ahead. */
  rolled: number;
  /** How sharply it turns to the right, in radians for each metre ahead. */
  curve: number;
  /** How far it has turned to the right altogether, in radians. */
  swung: number;
  /** How far its gun is set up, from 0 to 1. */
  up: number;
  /** For one with an arm: how far that is lowered, and how far its drum has turned, in radians. */
  arm?: number;
  spun?: number;
  /** For one with a dish: how far that has turned, in radians. */
  swept?: number;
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
/** How long the arm takes to come down and to go up again, and how fast the drum turns then. */
const [DOWN_SECONDS, UP_SECONDS, DRUM_RATE] = [0.45, 1.4, 11];
/** It gets ready for an enemy this close, in metres from its middle. */
const READY_M = 6;
/** The middle of the drum is so much lower than the top of what it cuts, and never lower than this. */
const [INTO_M, LOWEST_M] = [0.15, 0.98];
/** How far each blow drives the arm down, in radians, and for how long. */
const [BITES, BITE_SECONDS] = [0.075, 0.8];
/** How much the arm shakes while the drum is in something. */
const SHAKES = 0.006;
/** How long the arm of a wreck takes to fall. */
export const DROPS_SECONDS = 0.6;

/** How far the arm has to be lowered to bring its drum to a height. */
function lowered({ joint, drum, lowest = LOWEST_M }: Arm, height: number): number {
  const [up, ahead] = [drum[1] - joint[1], joint[2] - drum[2]];
  const wanted = (Math.max(lowest, height) - joint[1]) / Math.hypot(up, ahead);
  return Math.atan2(up, ahead) - Math.asin(Math.min(1, Math.max(-1, wanted)));
}

/** How fast a dish turns, in radians per second. */
const SWEEPS = 1.9;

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
  #shots = 0;
  #swung = 0;
  #up = 0;
  /** How far the arm is down, from 0 to 1, and how far that is for what it cuts. */
  #cuts = 0;
  #down = 0;
  #aims = 0;
  #spun = 0;
  #swept = 0;
  readonly #arm: Arm | undefined;
  readonly #dish: boolean;

  constructor({ arm, dish }: Pick<Rig, "arm" | "dish"> = {}) {
    this.#arm = arm;
    this.#dish = dish !== undefined;
    // Most of what it meets is a vehicle or a wall.
    if (arm) this.#down = this.#aims = lowered(arm, 1.5);
  }

  get doing(): string {
    if (this.#sinceBlow < CUTS_SECONDS) return "cuts";
    return this.#sinceShot < BACK_SECONDS + FORWARD_SECONDS ? "fires" : "stands by";
  }

  /** Which shot was the last one, as barrels take turns. */
  get barrel(): number {
    return Math.max(0, this.#shots - 1);
  }

  fire(_bearing = 0, struck?: Struck): void {
    if (!struck) {
      this.#sinceShot = 0;
      this.#shots++;
    } else {
      this.#sinceBlow = 0;
      if (this.#arm) this.#aims = lowered(this.#arm, struck.high - INTO_M);
    }
  }

  advance(moved: number, { heading, aim, gunUp, prey }: Situation, seconds: number): void {
    const turned = Math.sin(heading - (this.#heading ?? heading));
    this.#turret = aim - heading;
    this.#sinceShot += seconds;
    this.#rolled += moved;
    this.#swung += turned;
    this.#up = gunUp;
    this.#swept += SWEEPS * seconds;
    if (this.#arm) {
      const { ready = READY_M, rate = DRUM_RATE } = this.#arm;
      const works = this.#sinceBlow < CUTS_SECONDS || (prey !== undefined && prey < ready);
      const change = works ? seconds / DOWN_SECONDS : -seconds / UP_SECONDS;
      this.#cuts = Math.min(1, Math.max(0, this.#cuts + change));
      this.#down += (this.#aims - this.#down) * Math.min(1, (2 * seconds) / DOWN_SECONDS);
      this.#spun += this.#cuts * rate * seconds;
    }
    this.#sinceBlow += seconds;
    if (Math.abs(moved) > CREEPS * seconds) {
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
      swung: this.#swung,
      up: this.#up,
      ...(this.#arm && { arm: this.#lowers(this.#arm), spun: this.#spun }),
      ...(this.#dish && { swept: this.#swept }),
    };
  }

  #lowers({ raised }: Arm): number {
    const cuts = step(0, 1, this.#cuts);
    const blow = Math.min(1, this.#sinceBlow / BITE_SECONDS);
    // Down at once, and slowly out of it again.
    const bites = BITES * Math.sin(Math.PI * Math.sqrt(blow)) + SHAKES * Math.sin(3 * this.#spun);
    return -raised * (1 - cuts) + (this.#down + (blow < 1 ? bites : 0)) * cuts;
  }

  /** The wreck keeps its turret and its wheels the way they were, and drops its arm. */
  die(): (age: number) => Pose {
    const pose = { ...this.pose(), recoil: 0 };
    const [arm, from = 0] = [this.#arm, pose.arm];
    if (!arm) return () => pose;
    const fallen = Math.max(from, lowered(arm, 0));
    return (age) => {
      const part = Math.min(1, age / DROPS_SECONDS) ** 2;
      return { ...pose, arm: from + (fallen - from) * part };
    };
  }
}

const bones = Array.from({ length: WHEELS + 16 }, () => new THREE.Matrix4());
const fresh = (bone: number) => (bones[bone] as THREE.Matrix4).identity();
const [hull, turret, gun, arm, drum] = [HULL, TURRET, GUN, ARM, DRUM].map(
  (bone) => bones[bone] as THREE.Matrix4,
) as [THREE.Matrix4, THREE.Matrix4, THREE.Matrix4, THREE.Matrix4, THREE.Matrix4];
const back = new THREE.Matrix4();
/** Moves a gun against the way it points. */
const thrown = ([x, y, z]: Spot, by: number) => back.makeTranslation(-x * by, -y * by, -z * by);
const AHEAD: Spot = [0, 0, -1];

/**
 * Links that all look the same only have to go on by less than one of them. Then
 * they start again, and nobody can tell.
 */
function crawl(tracks: Tracks, first: number, { rolled, swung }: Pose): void {
  const { half, high, front, rear, radius } = tracks;
  const link = linkOf(tracks);
  [-1, 1].forEach((side, i) => {
    const gone = rolled - side * half * swung;
    const on = gone - Math.floor(gone / link) * link;
    const [bottom, back, top, ahead] = [0, 1, 2, 3].map((run) => fresh(first + 4 * i + run)) as [
      THREE.Matrix4,
      THREE.Matrix4,
      THREE.Matrix4,
      THREE.Matrix4,
    ];
    bottom.makeTranslation(0, 0, on);
    top.makeTranslation(0, 0, -on);
    hinge(back, [0, high, rear], on / radius, 0, 0);
    hinge(ahead, [0, high, front], on / radius, 0, 0);
  });
}

/** Writes the bones for a pose. */
export function bend(out: Float32Array, offset: number, rig: Rig | undefined, pose: Pose): void {
  hull.identity();
  turret.identity();
  gun.identity();
  arm.identity();
  drum.identity();
  if (rig) {
    const kick = rig.kick * pose.recoil;
    hinge(turret, rig.ring, 0, pose.turret, 0);
    gun.copy(turret).multiply(thrown(rig.along ?? AHEAD, kick));
    if (rig.arm) {
      const { arm: down = -rig.arm.raised, spun = 0 } = pose;
      hinge(arm, rig.arm.joint, down, 0, 0);
      hinge(drum.copy(arm), rig.arm.drum, spun, 0, 0);
    }
    if (rig.dish) hinge(drum.copy(turret), rig.dish, 0, pose.swept ?? 0, 0);
    if (rig.mount) {
      const { joint, along, packed } = rig.mount;
      hinge(arm, joint, packed * (1 - pose.up), 0, 0);
      gun.copy(arm).multiply(thrown(along, kick));
    }
    rig.legs?.forEach(({ joint, packed }, i) => {
      hinge(fresh(legsFrom(rig) + i), joint, -packed * (1 - pose.up), 0, 0);
    });
    if (rig.tracks) crawl(rig.tracks, runsFrom(rig), pose);
    // It turns about a point beside the wheels that do not steer.
    const rear = rig.wheels.find(({ steers }) => !steers)?.middle[2] ?? 0;
    rig.wheels.forEach(({ middle, radius, steers }, i) => {
      const angle = Math.atan(pose.curve * (rear - middle[2]));
      const steer = steers ? Math.min(MOST_STEER, Math.max(-MOST_STEER, angle)) : 0;
      hinge(fresh(WHEELS + i), middle, pose.rolled / radius, steer, 0);
    });
  }
  writeBones(out, offset, bones.slice(0, bonesIn(rig)));
}
