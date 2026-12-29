/** What a slinger is seen doing. It follows from what the simulation says. */

import type { Actor, Situation } from "../figures.ts";
import type { Gait } from "../gait.ts";
import { step } from "../joints.ts";
import { incline, type Slope } from "../place.ts";
import { Spring } from "../spring.ts";
import { fallen } from "./death.ts";
import { gaitOf } from "./gait.ts";
import { type Pose, STANDS_UP, seatOf } from "./pose.ts";
import { between, DRAWN, FLUNG, HELD, type Shape, THROWN } from "./tail.ts";
import {
  DRAW_SECONDS,
  FLUNG_SECONDS,
  GROWN_SECONDS,
  HASTY_SECONDS,
  RELEASE_SECONDS,
  SPROUTS_SECONDS,
  STAYS_SECONDS,
  UP_SECONDS,
} from "./throw.ts";

export { DEATH_SECONDS as STILL_AFTER } from "./death.ts";
export { bend, type Pose } from "./pose.ts";
export { RELEASE_SECONDS };

/** It gets ready for enemies up to this far away, in metres. */
export const REACH_M = 62;
/** Slower than this it stands, as far as its tail is concerned, in metres per second. */
const STANDS = 1;
/** Enemies further to one side than this are the business of its legs. */
const MOST_ASIDE = 1.2;
/** How fast it lowers its tail again if nobody is left to throw at. */
const LOWER_SECONDS = 1.1;
/** How far ahead and behind it feels the ground, in metres. */
const FEELS_M = 1;
/** How fast it tilts with the ground, per second, and how much of it. */
const [TILT_RATE, TILTS] = [7, 0.85];
/** It leans into its run as far as it does at this speed, in metres per second. */
const RUNS = 5;

const TURN = 2 * Math.PI;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

export class Slinger implements Actor<Pose> {
  readonly #id: number;
  readonly #gait: Gait;
  #heading: number | undefined;
  #slope: Slope | undefined;
  #seconds: number;
  /** How far the wave in its tail has gone, which is quicker while it walks. */
  #wave: number;
  #speed = 0;
  /** How far its tail is drawn back, from 0 to 1. */
  #drawn = 0;
  /** Seconds since it threw, and how far the tail was drawn back at that time. */
  #ago = Number.POSITIVE_INFINITY;
  #had = 0;
  /** How much of a lance it had then. */
  #left = 1;
  /** Where it throws, against its heading. */
  #aside = 0;
  /** The tail is long and stays behind when the body turns or stops. */
  readonly #trails = new Spring(26, 5);
  readonly #nods = new Spring(60, 9);

  constructor(id: number) {
    this.#id = id;
    this.#gait = gaitOf(id);
    this.#seconds = id * 1.73;
    this.#wave = id * 1.31;
  }

  get doing(): "walk" | "stand" | "draw" | "throw" {
    if (this.#ago < STAYS_SECONDS) return "throw";
    if (this.#gait.walks) return "walk";
    return this.#drawn > 0.5 ? "draw" : "stand";
  }

  get throws(): { right: number; ahead: number; high: number } {
    return seatOf(this.#posed(RELEASE_SECONDS));
  }

  fire(bearing: number): void {
    const off = bearing - (this.#heading ?? bearing);
    this.#left = this.#lance(this.#ago);
    this.#had = this.#drawn;
    this.#aside = limit(MOST_ASIDE, off - TURN * Math.round(off / TURN));
    this.#ago = 0;
    this.#drawn = 0;
  }

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const { heading, went, ground, prey } = around;
    const before = this.#heading ?? heading;
    this.#heading = heading;
    this.#seconds += seconds;
    const [sin, cos] = [Math.sin(before), Math.cos(before)];
    const [x, z] = went ? [went.x, went.z] : [moved * sin, -moved * cos];
    const [ahead, by] = [x * sin - z * cos, heading - before];
    const turned = by - TURN * Math.round(by / TURN);
    this.#gait.advance({ right: x * cos + z * sin, ahead, turned }, seconds);
    const speed = limit(12, ahead / seconds);
    const faster = (speed - this.#speed) * Math.min(1, 8 * seconds);
    this.#speed += faster;
    this.#wave += seconds * (1.15 + 1.8 * step(0, 1.2, this.#speed));
    this.#trails.push(-2.2 * turned);
    this.#trails.advance(seconds);
    this.#nods.push(-0.35 * faster);
    if (this.#ago < RELEASE_SECONDS && this.#ago + seconds >= RELEASE_SECONDS) this.#nods.push(1.1);
    this.#nods.advance(seconds);

    const { climb, bank } = incline(ground, FEELS_M);
    const now = this.#slope ?? { climb: climb * TILTS, bank: bank * TILTS };
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (climb * TILTS - now.climb) * part,
      bank: now.bank + (bank * TILTS - now.bank) * part,
    };

    this.#ago += seconds;
    const waits = prey !== undefined && prey < REACH_M && this.#speed < STANDS;
    const has = this.#ago > GROWN_SECONDS;
    const change = waits && has ? seconds / DRAW_SECONDS : -seconds / LOWER_SECONDS;
    this.#drawn = Math.min(1, Math.max(0, this.#drawn + change));
    if (this.#ago > UP_SECONDS) this.#aside *= Math.exp(-3 * seconds);
  }

  /** How much of it has grown. It is gone from the moment that it leaves. */
  #lance(ago: number): number {
    if (ago < RELEASE_SECONDS) {
      return this.#left + (1 - this.#left) * Math.min(1, ago / HASTY_SECONDS);
    }
    return step(SPROUTS_SECONDS, GROWN_SECONDS, ago);
  }

  /** What the tail does about a throw, and how much of the sway is left meanwhile. */
  #tail(ago: number): { shape: Shape; sways: number } {
    const drawn = between(HELD, DRAWN, step(0, 1, this.#drawn), 0.5);
    const sways = 1 - 0.7 * this.#drawn;
    if (ago >= UP_SECONDS) return { shape: drawn, sways };
    const had = between(HELD, DRAWN, step(0, 1, this.#had), 0.5);
    if (ago < HASTY_SECONDS) {
      return { shape: between(had, DRAWN, step(0, HASTY_SECONDS, ago)), sways: 0.3 };
    }
    if (ago < RELEASE_SECONDS) {
      const t = (ago - HASTY_SECONDS) / (RELEASE_SECONDS - HASTY_SECONDS);
      return { shape: between(DRAWN, THROWN, t, 0.4), sways: 0.3 };
    }
    if (ago < FLUNG_SECONDS) {
      const t = (ago - RELEASE_SECONDS) / (FLUNG_SECONDS - RELEASE_SECONDS);
      return { shape: between(THROWN, FLUNG, t * (2 - t)), sways: 0 };
    }
    const up = step(STAYS_SECONDS, UP_SECONDS, ago);
    return { shape: between(FLUNG, drawn, up, 0.4), sways: sways * up };
  }

  pose(): Pose {
    return this.#posed(this.#ago);
  }

  /** How it holds itself so many seconds after it threw. */
  #posed(ago: number): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    const { feet } = this.#gait;
    const t = this.#seconds;
    const [walk, run] = [step(0, 1.2, this.#speed), step(0, RUNS, this.#speed)];
    const breath = Math.sin(t * 1.9) * (1 - 0.7 * run);
    const lift = (leg: number) => feet[leg]?.lift ?? 0;
    // It hangs down on the side of a foot that is in the air.
    const over = limit(1, (lift(0) + lift(2) - lift(1) - lift(3)) / 0.6);
    const nose = limit(1, (lift(2) + lift(3) - lift(0) - lift(1)) / 0.6);
    const { shape, sways } = this.#tail(ago);
    const had = this.#had + (1 - this.#had) * Math.min(1, ago / HASTY_SECONDS);
    const drawn = step(0, 1, ago < STAYS_SECONDS ? had : this.#drawn);
    const flung = step(HASTY_SECONDS, RELEASE_SECONDS, ago) * (1 - step(STAYS_SECONDS, 1, ago));
    const aims = step(0, HASTY_SECONDS, ago) * (1 - step(STAYS_SECONDS, 1.2, ago));
    return {
      up: STANDS_UP + 0.025 * breath - 0.06 * drawn - 0.07 * run - 0.4 * Math.hypot(climb, bank),
      side: -0.03 * over,
      ahead: -0.16 * drawn * (1 - flung) + 0.2 * flung,
      pitch: 0.05 * walk + 0.05 * run + 0.04 * nose - 0.13 * drawn + 0.2 * flung + this.#nods.at,
      yaw: 0.25 * this.#aside * aims,
      roll: -0.035 * over,
      climb,
      bank,
      tail: this.#sway(shape, sways, walk),
      turn: 0.75 * this.#aside * aims,
      limp: 0,
      lies: 0,
      lance: this.#lance(ago),
      feet: feet.map(({ right, ahead, lift, turn }) => ({ right, ahead, lift, turn })),
    };
  }

  /** A wave goes along the tail, and gets larger. */
  #sway(tail: Shape, much: number, walk: number): Shape {
    const [t, trails, wide] = [this.#wave, this.#trails.at, 0.1 + 0.05 * walk];
    return tail.map(({ up, aside }, k) => {
      const share = (k + 1) / tail.length;
      return {
        up: up + much * 0.05 * share * Math.sin(t * 0.83 - k * 0.4),
        aside: aside + share * (much * wide * Math.sin(t - k * 0.45) + trails),
      };
    });
  }

  die({ ground }: Situation): (age: number) => Pose {
    // The dead do not hang over an edge.
    return fallen(this.pose(), this.#id, incline(ground, FEELS_M, false));
  }
}
