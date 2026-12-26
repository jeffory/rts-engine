/** Pausing a battle, and how fast it goes. */

import { PaceMark } from "./sight/pace-mark.ts";
import type { SimClient } from "./sim/client.ts";

/** How many times as fast as usual. */
export const SPEEDS: readonly number[] = [0.5, 1, 2, 4];

type Wish = "pause" | "slower" | "faster";

export function nextSpeed(speed: number, by: 1 | -1): number {
  const next =
    by > 0 ? SPEEDS.find((step) => step > speed) : SPEEDS.findLast((step) => step < speed);
  return next ?? speed;
}

/**
 * What a key asks for. Plus and minus are not in the same place on all
 * keyboards, so they go by what is written on them.
 */
export function paceKey({
  key,
  code,
  ctrlKey,
  altKey,
  metaKey,
}: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "altKey" | "metaKey">): Wish | undefined {
  if (ctrlKey || altKey || metaKey) return undefined;
  if (code === "Space") return "pause";
  // On some keyboards they are above a digit, and digits are groups.
  if (code.startsWith("Digit")) return undefined;
  if (key === "+" || key === "=") return "faster";
  return key === "-" ? "slower" : undefined;
}

export class Pace {
  readonly #sim: SimClient;
  readonly mark = new PaceMark({
    pause: () => this.#do("pause"),
    slower: () => this.#do("slower"),
    faster: () => this.#do("faster"),
    normal: () => void this.#sim.setPace({ speed: 1 }),
  });

  constructor(sim: SimClient) {
    this.#sim = sim;
    // Before anybody else: Space would also press the button that has the focus.
    // Enter still does.
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
    addEventListener("keyup", (event) => {
      if (wishOf(event) === "pause") event.preventDefault();
    });
    document.addEventListener("visibilitychange", () => this.#look());
    this.#look();
  }

  /** Call once per drawn frame. */
  frame(): void {
    const { paused, speed } = this.#sim.pace;
    this.mark.update(paused, speed, nextSpeed(speed, -1) < speed, nextSpeed(speed, 1) > speed);
  }

  /** Nobody misses a battle that they cannot see. They go on with it themselves. */
  #look(): void {
    if (document.hidden) void this.#sim.setPace({ paused: true });
  }

  #key(event: KeyboardEvent): void {
    const wish = wishOf(event);
    if (!wish) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat) this.#do(wish);
  }

  #do(wish: Wish): void {
    const { paused, speed } = this.#sim.pace;
    if (wish === "pause") void this.#sim.setPace({ paused: !paused });
    else void this.#sim.setPace({ speed: nextSpeed(speed, wish === "faster" ? 1 : -1) });
  }
}

/** Nothing while something is being typed or chosen. */
function wishOf(event: KeyboardEvent): Wish | undefined {
  const { target } = event;
  if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) return undefined;
  return paceKey(event);
}
