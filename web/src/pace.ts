/** Pausing a battle, and how fast it goes. */

import { keys, type Press } from "./keys.ts";
import { PaceMark } from "./sight/pace-mark.ts";
import type { SimClient } from "./sim/client.ts";

/** How many times as fast as usual. */
export const SPEEDS: readonly number[] = [0.5, 1, 2, 4];

const WISHES = ["pause", "slower", "faster"] as const;
type PaceWish = (typeof WISHES)[number];

export function nextSpeed(speed: number, by: 1 | -1): number {
  const next =
    by > 0 ? SPEEDS.find((step) => step > speed) : SPEEDS.findLast((step) => step < speed);
  return next ?? speed;
}

export function paceKey(press: Press): PaceWish | undefined {
  const wish = keys.wish(press);
  return WISHES.find((some) => some === wish);
}

export class Pace {
  readonly #sim: SimClient;
  readonly mark = new PaceMark({
    slower: () => this.#do("slower"),
    faster: () => this.#do("faster"),
    normal: () => void this.#sim.setPace({ speed: 1 }),
  });

  constructor(sim: SimClient) {
    this.#sim = sim;
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
    document.addEventListener("visibilitychange", () => this.#look());
    this.#look();
  }

  /** Call once per drawn frame. */
  frame(): void {
    const { paused, speed } = this.#sim.pace;
    const [slower, faster] = [nextSpeed(speed, -1) < speed, nextSpeed(speed, 1) > speed];
    // Whoever only watches has little else to do.
    this.mark.update(paused, speed, { slower, faster, always: this.#sim.watched });
  }

  /** Nobody misses a battle that they cannot see. They go on with it themselves. */
  #look(): void {
    if (document.hidden) void this.#sim.setPace({ paused: true });
  }

  #key(event: KeyboardEvent): void {
    const wish = paceKey(event);
    if (!wish) return;
    event.stopImmediatePropagation();
    if (!event.repeat) this.#do(wish);
  }

  #do(wish: PaceWish): void {
    const { paused, speed } = this.#sim.pace;
    if (wish === "pause") void this.#sim.setPace({ paused: !paused });
    else void this.#sim.setPace({ speed: nextSpeed(speed, wish === "faster" ? 1 : -1) });
  }
}
