/** Turns what the simulation says about a building of the swarm into movement. */

import { hash } from "../terrain/noise.ts";
import type { Stage } from "./brood-model.ts";

export interface Goal {
  /** From 0 to 1. */
  grown: number;
  /** In percent, once it has grown. */
  health: number;
  ruined: boolean;
}

/** Each second. A nest needs 25 of them, and is told in whole percent. */
const GROWS = 0.16;
const FALL_SECONDS = 1.1;
const SPROUT_SECONDS = 5;
/** From one part to the next when all of it goes down. */
const APART_SECONDS = 0.17;
const RUIN_SECONDS = 2.6;

export class Life {
  readonly stage: Stage;
  /** When it is the turn of each part to fall. */
  readonly #turns: readonly number[];
  #ruinedFor = 0;
  #still = false;

  constructor(parts: number, seed: number) {
    this.stage = {
      ...{ grown: 0, ruined: 0 },
      ...{ sprout: new Float32Array(parts).fill(1), down: new Float32Array(parts) },
    };
    const order = Array.from({ length: parts }, (_, i) => i).sort(
      (a, b) => hash(seed, a) - hash(seed, b),
    );
    this.#turns = order.map((_, part) => order.indexOf(part));
  }

  /** Whether nothing about it changes any more. Only what is destroyed is ever still. */
  get still(): boolean {
    return this.#still;
  }

  /** How many parts are broken. The last one stands until it is destroyed. */
  #broken({ health, ruined }: Goal): number {
    const parts = this.#turns.length;
    return ruined ? parts : Math.min(parts - 1, Math.floor(((100 - health) / 100) * parts));
  }

  /** For one that comes into sight: that is how it is already. */
  settle(goal: Goal): void {
    const broken = this.#broken(goal);
    this.stage.grown = goal.grown;
    this.stage.ruined = goal.ruined ? 1 : 0;
    this.#ruinedFor = goal.ruined ? RUIN_SECONDS : 0;
    this.stage.sprout.fill(1);
    this.#turns.forEach((turn, part) => {
      this.stage.down[part] = turn < broken ? 1 : 0;
    });
  }

  advance(goal: Goal, seconds: number): void {
    const { stage } = this;
    const { down, sprout } = stage;
    const broken = this.#broken(goal);
    const off = goal.grown - stage.grown;
    stage.grown += Math.sign(off) * Math.min(Math.abs(off), GROWS * seconds);
    if (goal.ruined) this.#ruinedFor += seconds;
    stage.ruined = Math.min(1, this.#ruinedFor / RUIN_SECONDS);
    this.#still = stage.ruined === 1;
    this.#turns.forEach((turn, part) => {
      const fallen = down[part] ?? 0;
      const due = turn < broken && (!goal.ruined || this.#ruinedFor > turn * APART_SECONDS);
      if (fallen < 1 && (due || fallen > 0)) {
        down[part] = Math.min(1, fallen + seconds / FALL_SECONDS);
        this.#still = false;
      } else if (fallen === 1 && turn >= broken) {
        [down[part], sprout[part]] = [0, 0];
      } else if (fallen === 0) {
        sprout[part] = Math.min(1, (sprout[part] ?? 1) + seconds / SPROUT_SECONDS);
      }
      if (down[part] !== 1 && goal.ruined) this.#still = false;
    });
  }
}
