/** Which alerts are heard, so that a bad moment is not a concert. */

import { isGrave } from "./log.ts";
import type { AlertKind } from "./lookout.ts";

/** Seconds between two sounds. Something more pressing does not wait for that. */
const QUIET = 3;

const pressing = (kind: AlertKind): number => (isGrave(kind) ? 2 : kind === "attack" ? 1 : 0);

export class Calls {
  #since = QUIET;
  /** How pressing the last one was. */
  #last = 0;

  /** `seconds` are real ones. */
  pass(seconds: number): void {
    this.#since += seconds;
  }

  /** The one of these new alerts to be heard, if any. */
  next(raised: readonly AlertKind[]): AlertKind | undefined {
    const [kind] = [...raised].sort((a, b) => pressing(b) - pressing(a));
    if (!kind) return undefined;
    if (this.#since < QUIET && pressing(kind) <= this.#last) return undefined;
    this.#since = 0;
    this.#last = pressing(kind);
    return kind;
  }
}
