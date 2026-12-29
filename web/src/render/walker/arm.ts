/** How the walker strikes: where its arm brings the hammer. */

import { IMPACT_SECONDS } from "../breaker/blow.ts";
import type { Around } from "../figures.ts";
import { step } from "../joints.ts";
import { ROOT, TIP, WRIST } from "./rig.ts";

export { IMPACT_SECONDS };

/** Where the wrist is, ahead of the middle of the cab and over the feet, and which way the chisel points. */
export interface Arm {
  ahead: number;
  high: number;
  /** In radians: 0 is straight ahead, and it is negative below that. */
  points: number;
}

const LONG_M = Math.hypot(TIP[1] - WRIST[1], TIP[2] - WRIST[2]);
/** Which way it points in the model. */
export const POINTS = Math.atan2(TIP[1] - WRIST[1], WRIST[2] - TIP[2]);

const degrees = (angle: number): number => (angle * Math.PI) / 180;
/** Folded, with the hammer in front of the cab. */
export const IDLE: Arm = { ahead: 2.65, high: 3.75, points: degrees(-82) };
/** High up, with the chisel to the front. */
export const HIGH: Arm = { ahead: 1.75, high: 5.3, points: degrees(-8) };

/** It strikes so far ahead at least and at most, and stands steeper the closer that is. */
const [NEAREST_M, FURTHEST_M] = [2.7, 4.7];
const [STEEP, FLAT] = [degrees(-88), degrees(-58)];

export const within = (away: number): number => Math.min(FURTHEST_M, Math.max(NEAREST_M, away));

/** With the point of the chisel on something. */
export function struckAt({ ahead, high }: Pick<Around, "ahead" | "high">): Arm {
  const far = (within(ahead) - NEAREST_M) / (FURTHEST_M - NEAREST_M);
  const points = STEEP + (FLAT - STEEP) * far;
  return {
    ahead: within(ahead) - LONG_M * Math.cos(points),
    high: high - LONG_M * Math.sin(points),
    points,
  };
}

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

/** From one to the other in an arc around the root of the arm. */
export function swung(from: Arm, to: Arm, t: number): Arm {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const [high, ahead] = [ROOT[1], -ROOT[2]];
  const polar = (arm: Arm) => {
    const [x, y] = [arm.ahead - ahead, arm.high - high];
    return { angle: Math.atan2(y, x), far: Math.hypot(x, y) };
  };
  const [a, b] = [polar(from), polar(to)];
  const [angle, far] = [lerp(a.angle, b.angle, t), lerp(a.far, b.far, t)];
  return {
    ahead: ahead + far * Math.cos(angle),
    high: high + far * Math.sin(angle),
    points: lerp(from.points, to.points, t),
  };
}

/** The hammer stays down until the first, and is back by the second. */
const [HOLDS_SECONDS, BACK_SECONDS] = [0.45, 1.5];
/** It bounces once as it hits. */
const BOUNCE = { metres: 0.14, seconds: 0.22 };

/** How much a blow still counts, some seconds after it began to fall. */
export const lasts = (ago: number): number => 1 - step(HOLDS_SECONDS, BACK_SECONDS, ago);

/** The arm some seconds after the hammer began to fall `from` somewhere. `then` is where it goes afterwards. */
export function strike(from: Arm, to: Arm, then: Arm, ago: number): Arm {
  // It gets faster all the way.
  if (ago < IMPACT_SECONDS) return swung(from, to, (ago / IMPACT_SECONDS) ** 1.6);
  const t = Math.min(1, (ago - IMPACT_SECONDS) / BOUNCE.seconds);
  const hit = { ...to, high: to.high + BOUNCE.metres * Math.sin(Math.PI * t) * (1 - t) };
  return swung(hit, then, 1 - lasts(ago));
}
