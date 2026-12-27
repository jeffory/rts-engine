/** Reads the answers about throwing something from `crates/sim/src/query.rs`. */

import type { Ground } from "../input/facing.ts";
import { TICKS_PER_SECOND } from "./interpolator.ts";

/** What a unit can be told to throw. Some fire their smoke from a gun. */
export type Load = "smoke" | "grenade";

const PLAN_WORDS = 6;
const READY = ["ready", "waits", "moves", "too-far", "busy", "own-side", "walls"] as const;

/** Whether a unit can throw something at a place, or why it cannot. */
export type Ready = (typeof READY)[number];

/** What an order to throw something comes to. */
export interface ThrowPlan {
  /** Who does it. If nobody can, whoever could soonest. */
  unit: number;
  ready: Ready;
  /** Seconds that it has to wait, or 0 if it is going to throw one elsewhere first. */
  waits: number;
  /** Where it does it from, and how far away from there it can. In metres. */
  from: Ground;
  reach: number;
  /** Each cloud, or how far a grenade reaches. */
  places: { x: number; z: number; wide: number }[];
}

/** Nothing if none of them has any. */
export function decodePlan(buffer: ArrayBuffer): ThrowPlan | undefined {
  const words = new Int32Array(buffer);
  if (words.length < PLAN_WORDS) return undefined;
  const [unit = 0, ready = 0, ticks = 0, x = 0, z = 0, reach = 0] = words;
  const metres = Array.from(words.subarray(PLAN_WORDS), (cm) => cm / 100);
  return {
    unit,
    ready: READY[ready] ?? "too-far",
    waits: ticks / TICKS_PER_SECOND,
    from: { x: x / 100, z: z / 100 },
    reach: reach / 100,
    places: Array.from({ length: metres.length / 3 }, (_, i) => {
      const [x = 0, z = 0, wide = 0] = metres.slice(3 * i);
      return { x, z, wide };
    }),
  };
}

/** How long a unit still has to wait until it can do it again, and in all. In seconds. */
export interface Wait {
  unit: number;
  left: number;
  all: number;
}

export function decodeWaits(buffer: ArrayBuffer): Wait[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / 3 }, (_, i) => {
    const [unit = 0, left = 0, all = 0] = words.subarray(3 * i);
    return { unit, left: left / TICKS_PER_SECOND, all: all / TICKS_PER_SECOND };
  });
}
