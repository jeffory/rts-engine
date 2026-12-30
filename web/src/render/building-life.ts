/** Turns what the simulation says about a building into movement of its parts. */

import { hash } from "../terrain/noise.ts";

export interface Goal {
  /** How much of it is built, from 0 to 1. */
  grown: number;
  /** In percent, once it is finished. */
  health: number;
  ruined: boolean;
}

/** How far a building is with everything that happens to it, from 0 to 1. */
export interface Stage {
  grown: number;
  ruined: number;
  /** For each part, how far it is in its place, and how far it has fallen. */
  sprout: Float32Array;
  down: Float32Array;
  /** How much of its pit still has earth over it, if it is opened from below. */
  covered?: number;
}

/** What `Life` has to know about a part. */
export interface Turn {
  /** From when on it is there, while `grown` goes from 0 to 1. */
  starts: number;
  /** It only comes down when all of it does, so many seconds after that began. */
  holds?: number;
  /** How many seconds it takes to fall. */
  falls?: number;
}

export interface Plan {
  parts: readonly Turn[];
  /** How long a part takes to come into its place. */
  sprout_s: number;
  /** From one part to the next when all of it goes down. */
  apart_s: number;
  ruin_s: number;
}

/** Each second. A nest needs 25 of them, and is told in whole percent. */
const GROWS = 0.16;
const FALL_SECONDS = 1.1;

export class Life {
  readonly stage: Stage;
  readonly #plan: Plan;
  /** When it is the turn of each part to fall. Those that hold come after all others. */
  readonly #turns: readonly number[];
  /** How many of them can break off before the end. */
  readonly #loose: number;
  #ruinedFor = 0;
  #still = false;

  constructor(plan: Plan, seed: number) {
    const { parts } = plan;
    this.#plan = plan;
    this.stage = {
      ...{ grown: 0, ruined: 0 },
      sprout: Float32Array.from(parts, ({ starts }) => (starts > 0 ? 0 : 1)),
      down: new Float32Array(parts.length),
    };
    const holds = (part: number) => (parts[part]?.holds === undefined ? 0 : 1);
    const order = parts
      .map((_, i) => i)
      .sort((a, b) => holds(a) - holds(b) || hash(seed, a) - hash(seed, b));
    this.#turns = parts.map((_, part) => order.indexOf(part));
    const loose = parts.filter(({ holds }) => holds === undefined).length;
    // Something stands until it is destroyed.
    this.#loose = Math.min(loose, parts.length - 1);
  }

  /** Whether nothing about it changes any more. Only what is destroyed is ever still. */
  get still(): boolean {
    return this.#still;
  }

  /** How many parts are broken. */
  #broken({ health, ruined }: Goal): number {
    if (ruined) return this.#turns.length;
    return Math.min(this.#loose, Math.floor(((100 - health) / 100) * (this.#loose + 1)));
  }

  /** For one that comes into sight: that is how it is already. */
  settle(goal: Goal): void {
    const broken = this.#broken(goal);
    this.stage.grown = goal.grown;
    this.stage.ruined = goal.ruined ? 1 : 0;
    this.#ruinedFor = goal.ruined ? this.#plan.ruin_s : 0;
    this.#turns.forEach((turn, part) => {
      this.stage.sprout[part] = this.#due(part) ? 1 : 0;
      this.stage.down[part] = turn < broken ? 1 : 0;
    });
  }

  /** Whether it is so far that this part belongs there. */
  #due(part: number): boolean {
    return this.stage.grown >= (this.#plan.parts[part]?.starts ?? 0);
  }

  advance(goal: Goal, seconds: number): void {
    const { stage } = this;
    const { down, sprout } = stage;
    const { parts, ruin_s, apart_s, sprout_s } = this.#plan;
    const broken = this.#broken(goal);
    const off = goal.grown - stage.grown;
    stage.grown += Math.sign(off) * Math.min(Math.abs(off), GROWS * seconds);
    if (goal.ruined) this.#ruinedFor += seconds;
    stage.ruined = Math.min(1, this.#ruinedFor / ruin_s);
    this.#still = stage.ruined === 1;
    this.#turns.forEach((turn, part) => {
      const { holds, falls = FALL_SECONDS } = parts[part] ?? {};
      const fallen = down[part] ?? 0;
      const waits = holds ?? turn * apart_s;
      const due = turn < broken && (!goal.ruined || this.#ruinedFor > waits);
      if (fallen < 1 && (due || fallen > 0)) {
        down[part] = Math.min(1, fallen + seconds / falls);
        this.#still = false;
      } else if (fallen === 1 && turn >= broken) {
        [down[part], sprout[part]] = [0, 0];
      } else if (fallen === 0) {
        // It goes away again faster than it came.
        const change = this.#due(part) ? seconds / sprout_s : (-3 * seconds) / sprout_s;
        sprout[part] = Math.min(1, Math.max(0, (sprout[part] ?? 1) + change));
      }
      if (down[part] !== 1 && goal.ruined) this.#still = false;
    });
  }
}
