/** What a delver is seen doing. It walks, waits, and digs. */

import { mix } from "../creature/pose.ts";
import type { Actor, Scoop, Situation } from "../figures.ts";
import type { Gait } from "../gait.ts";
import { step } from "../joints.ts";
import { incline, type Slope } from "../place.ts";
import { Spring } from "../spring.ts";
import { fallen } from "./death.ts";
import { leanAt, ROUND_SECONDS, scoopsIn, shovelAt } from "./dig.ts";
import { gaitOf } from "./gait.ts";
import { LAID, type Pose, type Shovel, STANDS_UP } from "./pose.ts";
import { HOMES } from "./rig.ts";

export { DEATH_SECONDS as STILL_AFTER } from "./death.ts";
export { bend, type Pose } from "./pose.ts";

/** How far ahead and behind it feels the ground, in metres. */
const FEELS_M = 1.4;
/** How fast it tilts with the ground, per second, and how much of it. */
const [TILT_RATE, TILTS] = [5, 0.95];
/** At this speed it hurries as much as it can, in metres per second. */
const RUNS = 4.5;
/** How it carries its shovels: with the claws up, and drawn in. */
const CARRIED: Shovel = {
  ...{ aside: 0.8, ahead: 1.62, high: 1.02, pitch: -0.42 },
  ...{ yaw: -0.08, roll: 0.1, out: 0.35 },
};
/** How long it takes to pick them up, and to lay them down. */
const [LIFTS_SECONDS, LAYS_SECONDS] = [0.3, 0.55];
/** How long it takes to begin with the digging, and to end it. */
const SETS_TO_SECONDS = 0.5;
/** Each foot that comes down shakes all of it, and its shovels more than that. */
const [DIPS, SHAKES] = [0.42, 0.75];
/** One breath takes so long. */
const BREATH_SECONDS = 3.6;
/** Now and then it pulls a shovel over the ground while it waits. */
const [PAWS_EVERY, PAW_SECONDS] = [5.5, 1.3];

const TURN = 2 * Math.PI;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

export class Delver implements Actor<Pose> {
  readonly #id: number;
  readonly #gait: Gait;
  #heading: number | undefined;
  #slope: Slope | undefined;
  #seconds: number;
  #speed = 0;
  /** How far its shovels are off the ground for the way, and how much it digs, from 0 to 1. */
  #carries = 0;
  #digs = 0;
  /** Rounds of the right shovel. */
  #round: number;
  #scoops: readonly Scoop[] = [];
  /** How calm it is, from 0 to 1. */
  #still = 0;
  readonly #down = HOMES.map(() => true);
  readonly #dip = new Spring(190, 15);
  readonly #shakes = new Spring(120, 9);
  /** Its rear follows its front through a turn. */
  readonly #trails = new Spring(38, 9);

  constructor(id: number) {
    this.#id = id;
    this.#gait = gaitOf(id);
    this.#seconds = id * 1.57;
    this.#round = id * 0.31;
  }

  get doing(): "walk" | "stand" | "dig" {
    if (this.#gait.walks) return "walk";
    return this.#digs > 0.5 ? "dig" : "stand";
  }

  get scoops(): readonly Scoop[] {
    return this.#scoops;
  }

  /** It has no weapon. */
  fire(): void {}

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) {
      this.#scoops = [];
      return;
    }
    const { heading, went, ground, working } = around;
    const before = this.#heading ?? heading;
    this.#heading = heading;
    this.#seconds += seconds;
    const [sin, cos] = [Math.sin(before), Math.cos(before)];
    const [x, z] = went ? [went.x, went.z] : [moved * sin, -moved * cos];
    const [ahead, by] = [x * sin - z * cos, heading - before];
    const turned = by - TURN * Math.round(by / TURN);
    this.#gait.advance({ right: x * cos + z * sin, ahead, turned }, seconds);
    this.#speed += (limit(8, ahead / seconds) - this.#speed) * Math.min(1, 8 * seconds);

    const { climb, bank } = incline(ground, FEELS_M);
    const now = this.#slope ?? { climb: climb * TILTS, bank: bank * TILTS };
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (climb * TILTS - now.climb) * part,
      bank: now.bank + (bank * TILTS - now.bank) * part,
    };
    const { walks } = this.#gait;
    this.#carries = clamp(
      this.#carries + (walks ? seconds / LIFTS_SECONDS : -seconds / LAYS_SECONDS),
    );
    const digs = working && !walks;
    this.#digs = clamp(this.#digs + ((digs ? 1 : -1) * seconds) / SETS_TO_SECONDS);
    this.#still = clamp(this.#still + (walks || this.#digs > 0 ? -4 * seconds : seconds));
    this.#dig(digs, seconds);
    this.#tread(seconds);
    this.#trails.push(-1.5 * turned);
    this.#trails.advance(seconds);
  }

  #dig(digs: boolean, seconds: number): void {
    const from = this.#round;
    if (this.#digs > 0) this.#round += seconds / ROUND_SECONDS;
    // A shovel that is only on its way there has no earth on it.
    this.#scoops = digs && this.#digs > 0.9 ? scoopsIn(from, this.#round) : [];
  }

  /** Every foot that comes down shakes it. */
  #tread(seconds: number): void {
    this.#gait.feet.forEach(({ planted }, leg) => {
      if (planted && !this.#down[leg]) {
        const hard = 0.4 + 0.6 * step(0, 3, this.#speed);
        this.#dip.push(-DIPS * hard);
        this.#shakes.push(-SHAKES * hard);
      }
      this.#down[leg] = planted;
    });
    this.#dip.advance(seconds);
    this.#shakes.advance(seconds);
  }

  /** How far a shovel is off its place on the ground while nothing happens. */
  #paws(side: 0 | 1): number {
    const round = this.#seconds / PAWS_EVERY;
    if (Math.floor(round) % 2 !== side) return 0;
    const t = ((round % 1) * PAWS_EVERY) / PAW_SECONDS;
    return t < 1 ? this.#still * Math.sin(Math.PI * t) ** 2 : 0;
  }

  /** `swing` is how far the front foot of the other side is ahead. */
  #shovel(side: 0 | 1, swing: number): Shovel {
    const paws = this.#paws(side);
    const laid = { ...LAID, ahead: LAID.ahead + 0.12 * paws, high: LAID.high + 0.16 * paws };
    laid.pitch = 0.1 * paws;
    const shakes = this.#shakes.at;
    const carried = {
      ...CARRIED,
      ahead: CARRIED.ahead + 0.16 * swing,
      high: CARRIED.high + 0.07 * swing + shakes,
      pitch: CARRIED.pitch - 0.12 * swing - 1.4 * shakes,
    };
    const held = mix(laid, carried, step(0, 1, this.#carries));
    const digs = step(0, 1, this.#digs);
    return digs === 0 ? held : mix(held, shovelAt(this.#round + (side === 0 ? 0.5 : 0)), digs);
  }

  pose(): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    const { feet } = this.#gait;
    const [walk, run] = [step(0, 1.2, this.#speed), step(0, RUNS, this.#speed)];
    const breath = Math.sin((TURN * this.#seconds) / BREATH_SECONDS);
    const foot = (leg: number) => (feet[leg]?.ahead ?? 0) - (HOMES[leg]?.ahead ?? 0);
    // Each shoulder and each hip goes ahead with its foot, so the body is a wave.
    const [front, hind] = [
      limit(1, (foot(0) - foot(1)) / 0.8),
      limit(1, (foot(2) - foot(3)) / 0.8),
    ];
    const lift = (leg: number) => feet[leg]?.lift ?? 0;
    const over = limit(1, (lift(0) + lift(2) - lift(1) - lift(3)) / 0.3);
    const digs = step(0, 1, this.#digs);
    const lean = leanAt(this.#round);
    const look = this.#still * Math.sin(this.#seconds * 0.62);
    const slow = 1 - 0.6 * run;
    return {
      // On a slope some of its short legs have further to reach.
      up: STANDS_UP + this.#dip.at - 0.02 * run - 0.03 * digs - 0.12 * Math.hypot(climb, bank),
      side: 0.03 * over,
      ahead: digs * lean.ahead,
      pitch: 0.012 * breath * slow - 0.015 * digs,
      yaw: 0.1 * front,
      roll: 0.03 * over + digs * lean.roll,
      climb,
      bank,
      chest: {
        pitch: 0.02 * walk + 0.012 * breath + digs * lean.chest.pitch,
        yaw: -0.05 * front + digs * lean.chest.yaw - 0.35 * this.#trails.at,
        roll: digs * lean.chest.roll,
      },
      head: {
        pitch: 0.03 * breath * slow - 0.05 * walk - 0.8 * this.#dip.at + digs * lean.head.pitch,
        yaw: 0.2 * look - 0.05 * front + digs * lean.head.yaw - 0.3 * this.#trails.at,
        roll: 0.05 * look - 0.03 * over,
      },
      rear: {
        pitch: -0.02 * walk + 0.4 * this.#dip.at,
        yaw: 0.12 * hind - 0.1 * front + this.#trails.at,
        roll: -0.04 * over,
      },
      tail: {
        pitch: 0.05 * breath * slow + 1.2 * this.#dip.at,
        yaw: 0.16 * hind + 1.4 * this.#trails.at,
        roll: 0,
      },
      swell: 0.035 * breath * slow,
      drawn: 0.025 * breath * slow,
      feet: feet.map(({ right, ahead, lift, turn }) => ({ right, ahead, lift, turn })),
      shovels: [this.#shovel(0, -front), this.#shovel(1, front)],
    };
  }

  die({ ground }: Situation): (age: number) => Pose {
    // The dead do not hang over an edge.
    return fallen(this.pose(), this.#id, incline(ground, FEELS_M, false));
  }
}

const clamp = (t: number): number => Math.min(1, Math.max(0, t));
