/** How loud all engines and all creatures are together, and from which side. */

import { LOOPS, type LoopName } from "./catalogue.ts";
import type { Heard } from "./mixer.ts";

export interface LoopLevel {
  left: number;
  right: number;
  rate: number;
}

/** What is left of it when standing still. */
const IDLES = 0.4;
/** The pitch when standing still, and how much of it speed adds. */
const [IDLE_RATE, SPEED_RATE] = [0.82, 0.3];

export class LoopLevels {
  /** Left and right hold the energy until `end`, and the rate a sum. */
  readonly #levels = new Map<LoopName, LoopLevel & { sum: number }>();

  constructor() {
    for (const name of Object.keys(LOOPS) as LoopName[]) {
      this.#levels.set(name, { left: 0, right: 0, rate: 1, sum: 0 });
    }
  }

  begin(): void {
    for (const level of this.#levels.values()) {
      level.left = level.right = level.rate = level.sum = 0;
    }
  }

  add(name: LoopName, { gain, pan }: Pick<Heard, "gain" | "pan">, speed: number): void {
    const level = this.#levels.get(name);
    if (!level) return;
    const { full } = LOOPS[name];
    const effort = full === 0 ? 1 : Math.min(1, speed / full);
    const energy = (gain * (IDLES + (1 - IDLES) * effort)) ** 2;
    const share = (pan + 1) / 2;
    level.left += energy * (1 - share);
    level.right += energy * share;
    level.rate += energy * (full === 0 ? 1 : IDLE_RATE + SPEED_RATE * effort);
    level.sum += energy;
  }

  end(): void {
    for (const [name, level] of this.#levels) {
      if (level.sum === 0) {
        level.rate = 1;
        continue;
      }
      level.rate /= level.sum;
      // Many together come close to the most, but never past it.
      const most = LOOPS[name].level / Math.sqrt(1 + level.sum);
      level.left = Math.sqrt(level.left) * most;
      level.right = Math.sqrt(level.right) * most;
    }
  }

  of(name: LoopName): LoopLevel {
    return this.#levels.get(name) ?? { left: 0, right: 0, rate: 1 };
  }
}
