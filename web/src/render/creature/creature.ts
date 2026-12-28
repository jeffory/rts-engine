/** What one creature is seen doing. It follows from what the simulation says. */

import type { Actor, Situation } from "../figures.ts";
import { step } from "../joints.ts";
import { incline } from "../place.ts";
import * as moves from "./moves.ts";
import { type Ground, mix, type Pose } from "./pose.ts";

type Doing = "wait" | "threaten" | "run";

/**
 * Faster than the first, in metres per second, it takes steps, and slower than
 * the second it stops. In between it goes on with what it was doing.
 */
const [SETS_OFF, STOPS] = [0.6, 0.35];
/** Nothing is this fast. It was put somewhere else. */
const MOST_SPEED = 25;
/** Slower than this it is shot down where it stands, and does not fall forward. */
const RUSHING = 3;
/** How long the blades stay up after a blow. */
const THREATENING_SECONDS = 2.5;
/** How long it takes to do something else. */
const CHANGE_SECONDS = 0.28;
/** Enemies further to one side than this get the blade of that side. */
const BESIDE = 0.45;
/** How far ahead and behind it feels the ground, in metres. */
const REACH_M = 0.9;
/** How fast it leans into turns, and tilts with the ground, per second. */
const [LEAN_RATE, TILT_RATE] = [7, 11];

const TURN = 2 * Math.PI;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

export class Creature implements Actor<Pose> {
  readonly #id: number;
  /** How much larger than the model it is drawn. */
  readonly #size: number;
  #state: Doing = "wait";
  /** Seconds since it began doing that. */
  #since = Number.POSITIVE_INFINITY;
  /**
   * The pose it had when it began, without any blow, which is added to whatever
   * it does. Nothing if nobody saw it.
   */
  #before: Pose | undefined;
  /** The same for the last pose that was asked for. */
  #under: Pose | undefined;
  #now: Pose | undefined;
  #speed = 0;
  /** Rounds of its legs. */
  #phase: number;
  #seconds: number;
  #heading: number | undefined;
  #lean = 0;
  /** Of the ground. Nothing before it was anywhere. */
  #slope: { climb: number; bank: number } | undefined;
  #blow: moves.Blow = "both";
  #blows: number;
  #ago = Number.POSITIVE_INFINITY;
  /** Set until the next frame, when it is known which way the creature faces. */
  #bearing: number | undefined;

  constructor(id: number, size = 1) {
    this.#id = id;
    this.#size = size;
    // No two of them take the same step at the same time.
    this.#phase = id * 0.37;
    this.#seconds = id * 1.37;
    this.#blows = id;
  }

  get doing(): Doing | "strike" {
    return this.#ago < moves.BLOW_SECONDS ? "strike" : this.#state;
  }

  fire(bearing: number): void {
    this.#bearing = bearing;
  }

  advance(way: number, { heading, ground: under }: Situation, seconds: number): void {
    if (seconds <= 0) return;
    // In terms of its legs, all ways are shorter for a larger one.
    const moved = way / this.#size;
    const ground = this.#scaled(under);
    const last = this.#now && this.#under;
    this.#now = undefined;
    this.#seconds += seconds;
    this.#since += seconds;
    this.#ago += seconds;

    const speed = Math.abs(moved) / seconds;
    const known = speed < MOST_SPEED;
    this.#speed += ((known ? speed : 0) - this.#speed) * Math.min(1, seconds * 14);
    if (known) this.#phase += moved / moves.strideAt(this.#speed);
    this.#turn(heading, seconds);

    const slope = incline(ground, REACH_M);
    const now = this.#slope ?? slope;
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (slope.climb - now.climb) * part,
      bank: now.bank + (slope.bank - now.bank) * part,
    };

    if (this.#bearing !== undefined) this.#strike(this.#bearing - heading);
    this.#bearing = undefined;

    const moving = this.#speed > (this.#state === "run" ? STOPS : SETS_OFF);
    const fighting = this.#ago < THREATENING_SECONDS;
    const state = moving ? "run" : fighting ? "threaten" : "wait";
    if (state !== this.#state) {
      this.#state = state;
      this.#before = last;
      this.#since = seconds;
    }
  }

  #turn(heading: number, seconds: number): void {
    const by = heading - (this.#heading ?? heading);
    this.#heading = heading;
    const rate = (by - TURN * Math.round(by / TURN)) / seconds;
    const lean = limit(1, (rate * this.#speed) / 12);
    this.#lean += (lean - this.#lean) * Math.min(1, seconds * LEAN_RATE);
  }

  #strike(off: number): void {
    const side = off - TURN * Math.round(off / TURN);
    const next = moves.BLOWS[this.#blows % moves.BLOWS.length] ?? "both";
    this.#blow = side > BESIDE ? "right" : side < -BESIDE ? "left" : next;
    this.#blows++;
    this.#ago = 0;
  }

  #scaled(ground: Ground): Ground {
    const size = this.#size;
    return (right, ahead) => ground(right * size, ahead * size) / size;
  }

  pose(): Pose {
    this.#now ??= this.#work();
    return this.#now;
  }

  #work(): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    let pose = this.#goal();
    if (this.#before && this.#since < CHANGE_SECONDS) {
      pose = mix(this.#before, pose, step(0, CHANGE_SECONDS, this.#since));
    }
    this.#under = pose;
    const still = 1 - Math.min(1, this.#speed / RUSHING);
    return { ...moves.strike(pose, this.#blow, this.#ago, still), climb, bank };
  }

  #goal(): Pose {
    switch (this.#state) {
      case "run":
        return moves.run(this.#phase, this.#speed, this.#lean);
      case "threaten":
        return moves.threaten(this.#seconds);
      case "wait":
        return moves.wait(this.#seconds);
    }
  }

  die({ dugIn, ground }: Situation): (age: number) => Pose {
    const from = this.pose();
    const [side, other] = [this.#id % 2 === 0 ? 1 : -1, this.#id % 3 === 0];
    const falls = this.#speed > RUSHING ? "plough" : "crumple";
    const way = dugIn ? "fold" : other ? "roll" : falls;
    // The dead do not hang over an edge.
    const { climb, bank } = incline(this.#scaled(ground), REACH_M, false);
    return (age) => {
      const down = step(0, 0.4, age);
      return {
        ...moves.die(from, way, age, side, this.#id * 0.21),
        climb: from.climb + (climb - from.climb) * down,
        bank: from.bank + (bank - from.bank) * down,
      };
    };
  }
}
