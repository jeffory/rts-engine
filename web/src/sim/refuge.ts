/** Reads the answer to `refuge` in `crates/sim/src/query.rs`. */

import { TICKS_PER_SECOND } from "./interpolator.ts";

/** Where units fall back to. In metres. */
export interface Refuge {
  x: number;
  z: number;
  radius: number;
  /** At their own edge of the map, which is the same place unless the player chose another. */
  edge: { x: number; z: number };
  chosen: boolean;
  /** How many new people can still come in this battle. */
  left: number;
  /** Those who are at the edge and lack something. */
  tended: Tended[];
}

/** Why nobody comes, as in `world/refill.rs`. */
export const Kept = { not: 0, underFire: 1, enemyNear: 2, nobodyLeft: 3, mapFull: 4 } as const;
export type Kept = (typeof Kept)[keyof typeof Kept];

/** How it stands with a unit that gets new people, or whose wounded are treated. */
export interface Tended {
  unit: number;
  kept: Kept;
  /** How many it has, and how many at full strength. */
  has: number;
  full: number;
  /** The next one is what goes along with the others. */
  companion: boolean;
  /** How far the next one is, and how long that still takes. */
  percent: number;
  seconds: number;
  /** Of those who are there, in percent. */
  health: number;
}

const HEAD = 7;
const ROW = 8;

/** Undefined in a battle without such a place. */
export function decodeRefuge(buffer: ArrayBuffer): Refuge | undefined {
  const words = new Int32Array(buffer);
  if (words.length < HEAD) return undefined;
  const [x = 0, z = 0, edgeX = 0, edgeZ = 0, radius = 0, chosen = 0, left = 0] = words;
  const tended: Tended[] = [];
  for (let at = HEAD; at + ROW <= words.length; at += ROW) {
    const row = words.subarray(at, at + ROW);
    const [unit = 0, kept = 0, has = 0, full = 0, companion = 0, percent = 0, ticks = 0] = row;
    tended.push({
      ...{ unit, kept: kept as Kept, has, full, companion: companion > 0, percent },
      ...{ seconds: Math.ceil(ticks / TICKS_PER_SECOND), health: row[ROW - 1] ?? 0 },
    });
  }
  return {
    x: x / 100,
    z: z / 100,
    radius: radius / 100,
    edge: { x: edgeX / 100, z: edgeZ / 100 },
    chosen: chosen > 0,
    left,
    tended,
  };
}

/** Somebody is on the way to it. */
export const isJoined = ({ kept, has, full }: Tended): boolean => kept === Kept.not && has < full;

/** Its wounded are treated. */
export const isHealed = ({ kept, health }: Tended): boolean =>
  health < 100 && kept !== Kept.underFire && kept !== Kept.enemyNear;
