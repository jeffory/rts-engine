/** How a delver digs: one shovel strikes while the other throws out what it has. */

import type { Scoop } from "../figures.ts";
import { type Bend, bladeOf, type Shovel, STRAIGHT } from "./pose.ts";

/** One round of a shovel takes so long. The other one is half a round behind. */
export const ROUND_SECONDS = 1.7;

/** A shovel at some moments of its round, from 0 to 1. */
const ROUND: readonly (readonly [at: number, Shovel])[] = [
  // Up and as far ahead as it gets.
  [0, { aside: 0.8, ahead: 1.9, high: 1.22, pitch: -0.45, yaw: 0, roll: 0, out: 0.3 }],
  // Into the ground, claws first.
  [0.15, { aside: 0.78, ahead: 1.95, high: 0.68, pitch: 0.35, yaw: 0, roll: 0, out: 0.2 }],
  // Towards itself, below the earth.
  [0.36, { aside: 0.74, ahead: 1.5, high: 0.72, pitch: 0.6, yaw: -0.1, roll: 0, out: 0.3 }],
  // Full, and up.
  [0.52, { aside: 0.9, ahead: 1.4, high: 1.05, pitch: 0, yaw: 0.2, roll: 0, out: 0.5 }],
  // Thrown out to the side.
  [0.68, { aside: 1.2, ahead: 1.35, high: 1.15, pitch: -0.35, yaw: 1.05, roll: 0.5, out: 0.7 }],
  [0.84, { aside: 1, ahead: 1.6, high: 1.25, pitch: -0.5, yaw: 0.5, roll: 0.2, out: 0.5 }],
];
/** When the claws go in, and when the earth leaves it. */
const [STRIKES, THROWS] = [0.13, 0.64];

const PARTS = ["aside", "ahead", "high", "pitch", "yaw", "roll", "out"] as const;

/** The shovel at some part of its round. It goes through all of them without a stop. */
export function shovelAt(round: number): Shovel {
  const t = round - Math.floor(round);
  const count = ROUND.length;
  const last = ROUND.findLastIndex(([at]) => at <= t);
  const key = (k: number) => {
    const [at, shovel] = ROUND[(k + count) % count] as readonly [number, Shovel];
    return { at: at + Math.floor(k / count), shovel };
  };
  const [before, from, to, after] = [key(last - 1), key(last), key(last + 1), key(last + 2)];
  const long = to.at - from.at;
  const s = (t - from.at) / long;
  const [s2, s3] = [s * s, s * s * s];
  const shovel = { ...from.shovel };
  for (const part of PARTS) {
    const [a, b] = [from.shovel[part], to.shovel[part]];
    const leaves = ((b - before.shovel[part]) / (to.at - before.at)) * long;
    const comes = ((after.shovel[part] - a) / (after.at - from.at)) * long;
    shovel[part] =
      (2 * s3 - 3 * s2 + 1) * a +
      (s3 - 2 * s2 + s) * leaves +
      (3 * s2 - 2 * s3) * b +
      (s3 - s2) * comes;
  }
  return shovel;
}

/** What the body does for it: it leans into each stroke, and turns with what is thrown. */
export function leanAt(round: number): { chest: Bend; head: Bend; ahead: number; roll: number } {
  const turn = 2 * Math.PI * round;
  // Two strokes in each round.
  const into = Math.cos(2 * (turn - 2 * Math.PI * 0.2));
  const aside = Math.sin(turn - 2 * Math.PI * 0.42);
  return {
    chest: { pitch: 0.13 + 0.07 * into, yaw: 0.16 * aside, roll: 0.05 * aside },
    head: { ...STRAIGHT, pitch: 0.12 + 0.05 * into, yaw: 0.1 * aside },
    ahead: 0.07 * into,
    roll: 0.02 * aside,
  };
}

/** What earth leaves the shovels while the round of the right one goes from one moment to another. */
export function scoopsIn(from: number, to: number): Scoop[] {
  const scoops: Scoop[] = [];
  for (const side of [0, 1] as const) {
    const shift = side === 0 ? 0.5 : 0;
    const passes = (at: number) => Math.floor(to + shift - at) > Math.floor(from + shift - at);
    const way = side === 0 ? -1 : 1;
    if (passes(STRIKES)) {
      const at = bladeOf(side, shovelAt(STRIKES));
      scoops.push({
        ...at,
        ahead: at.ahead + 0.3,
        high: 0,
        way: { right: 0, ahead: 0.6, high: 1.6 },
      });
    }
    if (passes(THROWS)) {
      const at = bladeOf(side, shovelAt(THROWS));
      scoops.push({ ...at, way: { right: 3.4 * way, ahead: -1.2, high: 3.4 } });
    }
  }
  return scoops;
}
