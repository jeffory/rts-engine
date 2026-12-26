/** How the dead come down from the ledge in a trench, and where they come to lie. */

import { LEDGE_DEEP_M } from "../terrain/timber.ts";
import type { Ledges } from "./ledges.ts";
import type { Place } from "./trench-places.ts";

/** They sit against the front of a ledge, turned this far along the trench. */
const TURNED = 0.95;
/** How far their middle is then from the foot of the wall behind the ledge. */
const SITS_M = LEDGE_DEEP_M + 0.4;
/** Seconds after they were hit. */
const [TIPS, LANDS, LIES] = [0.12, 0.58, 0.7];

export interface Fall {
  /** Where they stood, and how far that was above the floor. */
  x: number;
  z: number;
  above: number;
  /** Where they lie, and how far they turn on the way. */
  toX: number;
  toZ: number;
  turn: number;
}

/**
 * Nothing if there is no ledge around them. Those who are hit from the front go
 * over backwards and end up on the other side, unless that is far away.
 */
export function fallFrom(
  { x, z, y }: Readonly<Place>,
  floor: number,
  facing: number,
  ledges: Ledges,
  luck: number,
): Fall | undefined {
  let [least, wall]: [number, readonly number[]] = [Number.POSITIVE_INFINITY, []];
  for (const foot of ledges.near(x, z)) {
    const ahead = foot.outX * Math.sin(facing) - foot.outZ * Math.cos(facing);
    const cost = 0.5 * foot.away ** 2 + 1.2 * (1 - ahead);
    if (cost < least) [least, wall] = [cost, [foot.x, foot.z, foot.outX, foot.outZ]];
  }
  const [footX, footZ, outX, outZ] = wall;
  if (footX === undefined || footZ === undefined || outX === undefined || outZ === undefined) {
    return undefined;
  }
  const out = Math.atan2(outX, -outZ);
  const off = Math.sin(facing - out);
  const side = Math.abs(off) > 0.15 ? Math.sign(off) : luck > 0.5 ? 1 : -1;
  const turn = out + side * TURNED - facing;
  return {
    x,
    z,
    above: Math.max(0, y - floor),
    toX: footX + outX * SITS_M,
    toZ: footZ + outZ * SITS_M,
    turn: turn - 2 * Math.PI * Math.round(turn / (2 * Math.PI)),
  };
}

const share = (from: number, to: number, x: number): number =>
  Math.min(1, Math.max(0, (x - from) / (to - from)));

/** Where they are some seconds later, and how much of the turn is done. */
export function during(
  fall: Fall,
  age: number,
): { x: number; z: number; above: number; turned: number } {
  const [down, over] = [share(TIPS, LANDS, age), share(0, LIES, age)];
  const along = over * over * (3 - 2 * over);
  return {
    x: fall.x + (fall.toX - fall.x) * along,
    z: fall.z + (fall.toZ - fall.z) * along,
    above: fall.above * (1 - down * down),
    turned: fall.turn * along + 0,
  };
}
