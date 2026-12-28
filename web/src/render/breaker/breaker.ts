/** What a breaker is seen doing. It follows from what the simulation says. */

import type { Actor, Situation, Struck } from "../figures.ts";
import type { Gait } from "../gait.ts";
import { step } from "../joints.ts";
import { incline, type Slope } from "../place.ts";
import {
  BLOWS,
  type Blow,
  back,
  falling,
  hits,
  IMPACT_SECONDS,
  type Lean,
  lasts,
  plus,
  raised,
  raisedLean,
  strikes,
  struckLean,
  type Target,
  UPRIGHT,
} from "./blow.ts";
import { fallen } from "./death.ts";
import { feetOf, hammersOf } from "./gait.ts";
import { type Hammer, type Pose, REST } from "./pose.ts";

export { DEATH_SECONDS as STILL_AFTER } from "./death.ts";
export { bend, type Pose } from "./pose.ts";
export { IMPACT_SECONDS };

/** An enemy is close enough for its hammers at this distance, in metres. */
const REACH_M = 2.9;
/** It begins to raise them so long before it gets there. */
const EARLY_SECONDS = 0.6;
/** How long that takes on the way there, between two blows, and if nobody saw it coming. */
const [RAISE_SECONDS, AGAIN_SECONDS, HASTY_SECONDS] = [0.5, 0.8, 0.2];
/** The next blow comes after 2.4 to 4 seconds. In between it stands on its hammers. */
const [READY_AFTER, GIVES_UP_AFTER] = [1.5, 4.3];
const LOWER_SECONDS = 0.8;
/** This far up they can come down. */
const HIGH_ENOUGH = 0.9;
/** Enemies further to one side than this get the hammer of that side. */
const BESIDE = 0.45;
/**
 * It needs so much room up to the edge of an enemy, or else its hood is in there.
 * The simulation lets it get closer, so it is drawn further back by this at most.
 */
const [ROOM_M, MOST_BACK_M] = [1.9, 1.1];
/** How fast it steps back and forth for that, in metres per second. */
const STEPS_BACK = 1.6;
/** So far ahead they reach something high, and the ground. */
const [REACHES_HIGH_M, REACHES_LOW_M] = [2.95, 2.3];
/** How far ahead and behind it feels the ground, in metres. */
const FEELS_M = 1.1;
/** How fast it tilts with the ground, per second, and how much of it. */
const [TILT_RATE, TILTS] = [6, 0.9];
/** At this speed it leans forward as far as it does, in metres per second. */
const RUNS = 5;
/** Now and then it moves a hammer while it stands. */
const [SHIFTS_EVERY, SHIFT_SECONDS] = [6.5, 1.1];

const TURN = 2 * Math.PI;
const limit = (most: number, x: number): number => Math.min(most, Math.max(-most, x));

type Pair = readonly [Hammer, Hammer];

export class Breaker implements Actor<Pose> {
  readonly #id: number;
  readonly #feet: Gait;
  readonly #hammers: Gait;
  #heading: number | undefined;
  #slope: Slope | undefined;
  #seconds: number;
  #speed = 0;
  /** How calm it is, from 0 to 1. */
  #still = 0;
  /** How far each hammer is raised, from 0 to 1. */
  readonly #up: [number, number] = [0, 0];
  #blows: number;
  /** The blow that is raised, and the one before it. */
  #next: Blow;
  #last: Blow = "both";
  /** Set until the hammers are high enough to come down on it. */
  #aim: Target | undefined;
  #target: Target = { right: 0, ahead: REACHES_LOW_M, high: 0 };
  /** Seconds since they began to come down, and from where. */
  #ago = Number.POSITIVE_INFINITY;
  #from: { lean: Lean; hammers: Pair } = { lean: UPRIGHT, hammers: REST.hammers };
  /** How far it is pressed down by its own weight, and how fast that changes. */
  #dip = 0;
  #dips = 0;
  readonly #down = [true, true];
  #back = 0;

  constructor(id: number) {
    this.#id = id;
    this.#feet = feetOf(id);
    this.#hammers = hammersOf(id);
    this.#seconds = id * 1.37;
    this.#blows = id;
    this.#next = BLOWS[id % BLOWS.length] ?? "both";
  }

  get doing(): "walk" | "stand" | "raise" | "strike" {
    if (this.#aim || this.#ago < IMPACT_SECONDS + 0.3) return "strike";
    if (Math.max(...this.#up) > 0.5) return "raise";
    return this.#hammers.walks ? "walk" : "stand";
  }

  get landing(): Target[] {
    const { right, ahead, high } = this.#aim ?? this.#target;
    return hits(this.#aim ? this.#next : this.#last, { right, ahead: ahead - this.#back, high });
  }

  fire(bearing: number, { away, high }: Struck = { away: REACHES_LOW_M, high: 0 }): void {
    const off = bearing - (this.#heading ?? bearing);
    const side = limit(1.2, off - TURN * Math.round(off / TURN));
    if (Math.abs(side) > BESIDE) this.#next = side > 0 ? "right" : "left";
    // Not into the middle of something large, but onto its edge.
    const far = Math.min(away + this.#back, high > 1 ? REACHES_HIGH_M : REACHES_LOW_M);
    this.#aim = { right: far * Math.sin(side), ahead: far * Math.cos(side), high };
  }

  advance(moved: number, around: Situation, seconds: number): void {
    if (seconds <= 0) return;
    const { heading, went, ground, prey } = around;
    const before = this.#heading ?? heading;
    this.#heading = heading;
    this.#seconds += seconds;
    this.#ago += seconds;
    const [sin, cos] = [Math.sin(before), Math.cos(before)];
    const [x, z] = went ? [went.x, went.z] : [moved * sin, -moved * cos];
    const [gone, by] = [x * sin - z * cos, heading - before];
    const ahead = gone - this.#stepBack(prey, seconds);
    const way = { right: x * cos + z * sin, ahead, turned: by - TURN * Math.round(by / TURN) };
    this.#feet.advance(way, seconds);
    this.#hammers.advance(way, seconds);
    this.#speed += (limit(12, ahead / seconds) - this.#speed) * Math.min(1, 8 * seconds);

    const { climb, bank } = incline(ground, FEELS_M);
    const now = this.#slope ?? { climb: climb * TILTS, bank: bank * TILTS };
    const part = Math.min(1, seconds * TILT_RATE);
    this.#slope = {
      climb: now.climb + (climb * TILTS - now.climb) * part,
      bank: now.bank + (bank * TILTS - now.bank) * part,
    };
    this.#raise(prey, seconds);
    const calm = !this.#hammers.walks && Math.max(...this.#up) === 0 && this.#ago > READY_AFTER;
    this.#still = Math.min(1, Math.max(0, this.#still + (calm ? seconds : -5 * seconds)));
    this.#sink(seconds);
  }

  /** Makes room for its hood in front of an enemy. Returns how far it goes back for that. */
  #stepBack(prey: number | undefined, seconds: number): number {
    const slow = prey !== undefined && this.#speed < 1;
    const wanted = slow ? Math.min(MOST_BACK_M, Math.max(0, ROOM_M - prey)) : 0;
    const by = limit(STEPS_BACK * seconds, wanted - this.#back);
    this.#back += by;
    return by;
  }

  /** Raises the hammers in time for the next blow, or lowers them again. */
  #raise(prey: number | undefined, seconds: number): void {
    const close = prey !== undefined && prey < REACH_M + Math.max(0, this.#speed) * EARLY_SECONDS;
    const fights = prey !== undefined && this.#ago < GIVES_UP_AFTER;
    const wants = this.#aim !== undefined || (this.#ago > READY_AFTER && (fights || close));
    const takes = this.#aim ? HASTY_SECONDS : fights ? AGAIN_SECONDS : RAISE_SECONDS;
    for (const side of [0, 1] as const) {
      const by = wants && strikes(this.#next, side) ? seconds / takes : -seconds / LOWER_SECONDS;
      this.#up[side] = Math.min(1, Math.max(0, this.#up[side] + by));
    }
    if (this.#aim) this.#drop(this.#aim);
  }

  /** Lets the hammers come down, if they are up. */
  #drop(aim: Target): void {
    const falls = ([0, 1] as const).filter((side) => strikes(this.#next, side));
    if (falls.some((side) => this.#up[side] < HIGH_ENOUGH)) return;
    const [lean, hammers] = [this.#lean(), this.#arms()];
    for (const side of falls) this.#up[side] = 0;
    this.#from = { lean: plus(lean, raisedLean(this.#up), -1), hammers };
    this.#target = aim;
    this.#aim = undefined;
    this.#ago = 0;
    this.#last = this.#next;
    this.#next = BLOWS[++this.#blows % BLOWS.length] ?? "both";
  }

  /** Every hammer that comes down shakes it. */
  #sink(seconds: number): void {
    this.#hammers.feet.forEach(({ planted }, side) => {
      const down = planted && this.#shift(side) === 0;
      if (down && !this.#down[side]) this.#dips -= planted && this.#hammers.walks ? 2 : 0.9;
      this.#down[side] = down;
    });
    if (this.#ago >= IMPACT_SECONDS && this.#ago - seconds < IMPACT_SECONDS) this.#dips -= 2.6;
    // In small steps, as a spring runs away at a low frame rate.
    for (let left = seconds; left > 0; left -= 0.01) {
      const dt = Math.min(0.01, left);
      this.#dips += (-240 * this.#dip - 17 * this.#dips) * dt;
      this.#dip += this.#dips * dt;
    }
  }

  /** How high it lifts a hammer for a moment while it has nothing to do. */
  #shift(side: number): number {
    const round = this.#seconds / SHIFTS_EVERY;
    if (Math.floor(round) % 2 !== side) return 0;
    const t = ((round % 1) * SHIFTS_EVERY) / SHIFT_SECONDS;
    return t < 1 ? 0.22 * this.#still * Math.sin(Math.PI * t) : 0;
  }

  #lean(): Lean {
    const up = raisedLean(this.#up);
    const struck = struckLean(this.#last);
    if (this.#ago >= IMPACT_SECONDS) return plus(up, struck, lasts(this.#ago));
    const t = (this.#ago / IMPACT_SECONDS) ** 1.5;
    return plus(plus(up, this.#from.lean, 1 - t), struck, t);
  }

  #arms(): Pair {
    return [this.#arm(0), this.#arm(1)];
  }

  #arm(side: 0 | 1): Hammer {
    const { right, ahead, lift, turn } = this.#hammers.feet[side] ?? REST.hammers[side];
    let hammer: Hammer = { right, ahead, lift: lift + this.#shift(side), turn, out: 0 };
    const left = lasts(this.#ago);
    if (left > 0 && strikes(this.#last, side)) {
      const t = Math.min(1, this.#ago / IMPACT_SECONDS);
      const struck = falling(this.#from.hammers[side], this.#last, side, this.#target, t);
      hammer = back(struck, hammer, left);
    }
    return raised(hammer, side, this.#up[side], this.#seconds);
  }

  pose(): Pose {
    const { climb, bank } = this.#slope ?? { climb: 0, bank: 0 };
    const [left, right] = this.#hammers.feet;
    const run = step(0, RUNS, this.#speed);
    // The shoulder goes ahead with its hammer, and the weight is on the other one.
    const swing = limit(1, ((left?.ahead ?? 0) - (right?.ahead ?? 0)) / 1.6);
    const over = limit(1, ((left?.lift ?? 0) - (right?.lift ?? 0)) / 0.6);
    const breath = Math.sin(this.#seconds * 1.6) * (1 - 0.6 * run);
    const lean = this.#lean();
    const walk = step(0, 1.5, this.#speed);
    const [pitch, bow] = [0.04 * (walk + run), 0.12 * walk + 0.1 * run + 0.014 * breath];
    return {
      // Its legs are short, and on a slope some of them have further to reach.
      up: lean.up + this.#dip - 0.07 * run + 0.008 * breath - 0.65 * Math.hypot(climb, bank),
      side: 0.06 * over,
      ahead: lean.ahead,
      pitch: pitch + lean.pitch,
      yaw: -0.05 * swing,
      roll: 0.03 * over,
      bow: bow + lean.bow,
      twist: 0.17 * swing + lean.twist,
      sway: 0.07 * over,
      nod: lean.nod - 0.6 * (pitch + bow),
      look: 0.13 * this.#still * Math.sin(this.#seconds * 0.6),
      climb,
      bank,
      back: this.#back,
      feet: this.#feet.feet.map(({ right, ahead, lift, turn }) => ({ right, ahead, lift, turn })),
      hammers: this.#arms(),
    };
  }

  die({ ground }: Situation): (age: number) => Pose {
    // The dead do not hang over an edge.
    return fallen(this.pose(), this.#id, incline(ground, FEELS_M, false));
  }
}
