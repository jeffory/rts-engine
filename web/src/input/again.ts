/** Notices a second click on the same place soon after the first. */

import type { Spot } from "./right-button.ts";

export const DOUBLE_MS = 320;
/** A hand that clicks twice is not quite still. */
const NEAR_PX = 12;

export class Again<T> {
  #first: { spot: Spot; until: number; about: T } | undefined;

  /** A click was made, which was about something. */
  note(spot: Spot, now: number, about: T): void {
    this.#first = { spot, until: now + DOUBLE_MS, about };
  }

  forget(): void {
    this.#first = undefined;
  }

  /** What the first click was about, if one here and now is the second. */
  of({ x, y }: Spot, now: number): T | undefined {
    if (!this.#first || now >= this.#first.until) return undefined;
    const { spot, about } = this.#first;
    return Math.hypot(x - spot.x, y - spot.y) <= NEAR_PX ? about : undefined;
  }
}
