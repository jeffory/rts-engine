/** Reads the answers about smoke from `crates/sim/src/query.rs`. */

import type { Ground } from "../input/facing.ts";
import { TICKS_PER_SECOND } from "./interpolator.ts";

const WORDS = 8;
const PLAN_WORDS = 6;

/** Smoke that the player knows of. It does not move, so its place tells it from others. */
export interface Cloud {
  /** Its middle, in metres. */
  x: number;
  z: number;
  /** The radius that it spreads to, and the one it has now. */
  wide: number;
  radius: number;
  /** Whether the player's own side laid it. */
  own: boolean;
  /** Ticks until it lands, or 0. Nobody hears of smoke of others that is still in the air. */
  lands: number;
  /** Ticks until nothing is left of it. Of the smoke of others nobody knows that. */
  left: number | undefined;
  /** The unit that lays it. Of the smoke of others nobody knows that either. */
  by: number | undefined;
}

export function decodeSmoke(buffer: ArrayBuffer): Cloud[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / WORDS }, (_, i) => {
    const row = words.subarray(i * WORDS, (i + 1) * WORDS);
    const [x = 0, z = 0, wide = 0, radius = 0, own = 0, lands = 0, left = -1, by = -1] = row;
    return {
      x: x / 100,
      z: z / 100,
      wide: wide / 100,
      radius: radius / 100,
      own: own === 1,
      lands,
      left: left < 0 ? undefined : left,
      by: by < 0 ? undefined : by,
    };
  });
}

const LAYING = ["ready", "waits", "moves", "too-far"] as const;

/** Whether a unit can lay smoke at a place, or why it cannot. */
export type Laying = (typeof LAYING)[number];

/** What an order for smoke comes to. */
export interface SmokePlan {
  /** Who does it. If nobody can, whoever could soonest. */
  unit: number;
  laying: Laying;
  /** Seconds that it has to wait, or 0 if it is going to lay some elsewhere first. */
  waits: number;
  /** Where it does it from, and how far away from there it can. In metres. */
  from: Ground;
  reach: number;
  clouds: { x: number; z: number; wide: number }[];
}

/** Nothing if none of them has any smoke. */
export function decodePlan(buffer: ArrayBuffer): SmokePlan | undefined {
  const words = new Int32Array(buffer);
  if (words.length < PLAN_WORDS) return undefined;
  const [unit = 0, laying = 0, ticks = 0, x = 0, z = 0, reach = 0] = words;
  const metres = Array.from(words.subarray(PLAN_WORDS), (cm) => cm / 100);
  return {
    unit,
    laying: LAYING[laying] ?? "too-far",
    waits: ticks / TICKS_PER_SECOND,
    from: { x: x / 100, z: z / 100 },
    reach: reach / 100,
    clouds: Array.from({ length: metres.length / 3 }, (_, i) => {
      const [x = 0, z = 0, wide = 0] = metres.slice(3 * i);
      return { x, z, wide };
    }),
  };
}

/** How long a unit still has to wait until it can lay smoke again, and in all. In seconds. */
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
