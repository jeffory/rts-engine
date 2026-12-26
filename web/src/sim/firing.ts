/** Reads the answers to `fire_at` and `fired_at` from `crates/sim/src/query.rs`. */

import type { Ground } from "../input/facing.ts";
import type { Harm } from "./outlook.ts";

const VERDICTS = ["fires", "short", "own-side", "too-close", "too-far", "blocked"] as const;
const WALLS: readonly Harm[] = ["nothing", "little", "well"];
const WORDS = 11;

/** Whether a unit fires at a place, or why it does not. Something is in the way of `short` shells. */
export type Verdict = (typeof VERDICTS)[number];

/** What an order to fire at a place comes to for one unit. */
export interface Firing {
  unit: number;
  verdict: Verdict;
  /** The kind of unit of their own side that is in danger there. */
  whom: number | undefined;
  /** It has other orders to carry out first. */
  queued: boolean;
  /** Where it fires from. */
  from: Ground;
  /** The middle of where its shells land. */
  at: Ground;
  /** In metres: how far from there they land at most, and how far they do harm. */
  spread: number;
  danger: number;
  /** What they do to the walls that stand there. */
  walls: Harm | undefined;
}

export function decodeFirings(buffer: ArrayBuffer): Firing[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / WORDS }, (_, i) => {
    const word = (n: number) => words[WORDS * i + n] ?? 0;
    const whom = word(2);
    return {
      unit: word(0),
      verdict: VERDICTS[word(1)] ?? "blocked",
      whom: whom < 0 ? undefined : whom,
      queued: word(3) === 1,
      from: { x: word(4) / 100, z: word(5) / 100 },
      at: { x: word(6) / 100, z: word(7) / 100 },
      spread: word(8) / 100,
      danger: word(9) / 100,
      walls: WALLS[word(10)],
    };
  });
}

/** Whether the order is worth giving: it fires, or will as soon as its own side has left. */
export const isAllowed = ({ verdict }: Firing): boolean =>
  verdict === "fires" || verdict === "short" || verdict === "own-side";
