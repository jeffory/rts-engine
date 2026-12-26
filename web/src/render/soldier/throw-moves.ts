/**
 * How soldiers throw something by hand. The right hand lets go of the weapon,
 * and the left one holds it meanwhile. What they throw is up to others.
 */

import { knees, type Manner } from "./moves.ts";
import { type Pose, pose } from "./pose.ts";
import type { Rig } from "./rig.ts";

/** When it leaves the hand, and when both hands are back on the weapon, in seconds. */
export const [RELEASE_SECONDS, THROW_SECONDS] = [0.6, 1.25];

/** A throw that somebody has begun. */
export interface Throw {
  /** Seconds since then. */
  ago: number;
  /** Where the target is, in radians to the right of straight ahead. */
  side: number;
}
export const NO_THROW: Throw = { ago: Number.POSITIVE_INFINITY, side: 0 };

/** On their feet, on one knee, at the edge of a trench, or behind it with the head down. */
export type Footing = "stand" | "kneel" | "edge" | "below";

const clamp = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

/** The arm is back by the first, has gone through by the second, and is on its way home then. */
const [BACK_SECONDS, THROUGH_SECONDS] = [0.36, 0.82];
/** Where the arm is then, and as it lets go. See `Pose.swing`. */
const [BACK, LETS_GO, THROUGH] = [-1, 0.05, 2.1];
/** The back and the arms cannot turn any further than this. */
const MOST_SIDE = 1.2;

/** From 0 to 1 while the arm comes forward, fastest as it lets go. */
function forward(ago: number): number {
  if (ago <= RELEASE_SECONDS)
    return clamp((ago - BACK_SECONDS) / (RELEASE_SECONDS - BACK_SECONDS)) ** 2;
  return 1 + smooth(RELEASE_SECONDS, THROUGH_SECONDS, ago);
}

/** Has somebody throw with the upper body, whatever the legs do. */
export function throwing(manner: Manner, p: Pose, { ago, side }: Throw, room = 1): Pose {
  if (ago <= 0 || ago >= THROW_SECONDS) return p;
  const share = smooth(0, 0.25, ago) * smooth(THROW_SECONDS, THROUGH_SECONDS, ago);
  const swung = forward(ago);
  const [first, then] = [Math.min(1, swung), Math.max(0, swung - 1)];
  p.throws = share;
  p.swing = lerp(lerp(BACK, LETS_GO, first), THROUGH, then);
  p.reach = lerp(lerp(0.62, 0.98, first), 0.8, then);
  const turned = 0.65 * Math.min(MOST_SIDE, Math.max(-MOST_SIDE, side));
  const twist = lerp(lerp(0.55, -0.2, first), -0.45, then) * room;
  p.twist = lerp(p.twist, turned + twist, share);
  p.bend += lerp(lerp(-0.2, 0.12, first), 0.3, then) * room * share;
  // The eyes stay on the target.
  p.look = lerp(p.look, 0.35 * side - 0.8 * twist, share);
  // The left hand lets the weapon sink, unless that lies on the shoulder.
  if (!manner.planted) {
    p.raise = lerp(p.raise, -0.1, share);
    p.across = lerp(p.across, 0.1, share);
    p.heave = lerp(p.heave, -0.1, share);
    p.back = lerp(p.back, 0, share);
  }
  return p;
}

/** The same for somebody who stays in place. */
export function toss(
  rig: Rig,
  manner: Manner,
  thrown: Throw,
  footing: Footing,
  seconds: number,
): Pose {
  const { ago } = thrown;
  const steps = smooth(BACK_SECONDS - 0.06, RELEASE_SECONDS, ago);
  const p = STANCES[footing](rig, steps);
  p.bend += 0.01 * Math.sin(seconds * 1.7);
  return throwing(manner, p, thrown, footing === "below" ? 0.5 : 1);
}

/** `steps` goes from 0 to 1 as the weight goes forward. */
const STANCES: Record<Footing, (rig: Rig, steps: number) => Pose> = {
  stand: (rig, steps) =>
    pose(rig, {
      up: -0.09,
      ahead: lerp(-0.1, 0.14, steps),
      left: {
        ahead: lerp(0.12, 0.42, steps),
        lift: 0.12 * Math.sin(Math.PI * steps),
        x: -0.16,
        turn: -0.1,
      },
      right: { ahead: -0.3, x: 0.17, turn: 0.6, pitch: 0.55 * steps },
    }),
  kneel: (rig, steps) => {
    const p = knees(rig);
    p.ahead += lerp(-0.05, 0.08, steps);
    return p;
  },
  edge: (rig, steps) =>
    pose(rig, {
      up: -0.05,
      ahead: lerp(-0.08, 0.05, steps),
      left: { ahead: 0.05, x: -0.19, turn: -0.45 },
      right: { ahead: -0.2, x: 0.2, turn: 0.8, pitch: 0.3 * steps },
    }),
  below: (rig) => {
    const knee = { kneeOut: 0.8, kneeUp: 0.3 };
    return pose(rig, {
      up: -0.68,
      pitch: 0.05,
      nod: 0.35,
      left: { ...knee, x: -0.2, ahead: 0.14, turn: -0.5, pitch: 0.2 },
      right: { ...knee, x: 0.2, ahead: -0.14, turn: 0.7, pitch: 0.5 },
    });
  },
};
