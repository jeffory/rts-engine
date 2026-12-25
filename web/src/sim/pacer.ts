import { TICKS_PER_SECOND } from "./interpolator.ts";

/** Ticks one wake-up may run. Anything beyond that is dropped, not owed. */
const MAX_CATCH_UP = 5;

/** Turns wall-clock time into a whole number of ticks. */
export class Pacer {
  paused = false;
  speed = 1;
  #last: number | undefined;
  #owed = 0;

  /** How many ticks to run now. */
  due(nowMs: number): number {
    const elapsed = nowMs - (this.#last ?? nowMs);
    this.#last = nowMs;
    if (this.paused) {
      this.#owed = 0;
      return 0;
    }
    this.#owed += (elapsed / 1000) * TICKS_PER_SECOND * this.speed;
    const limit = MAX_CATCH_UP * Math.max(1, this.speed);
    if (this.#owed > limit) this.#owed = limit;
    const ticks = Math.floor(this.#owed);
    this.#owed -= ticks;
    return ticks;
  }
}
