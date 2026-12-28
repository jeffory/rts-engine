/** How the breaker strikes: where its hammers go, and what the rest of it does. */

import { step } from "../joints.ts";
import type { Hammer, Pose } from "./pose.ts";

/** Which hammers come down. */
export type Blow = "both" | "left" | "right";
/** One after the other, so that it does not look like a machine. */
export const BLOWS: readonly Blow[] = ["both", "right", "both", "left"];
export const strikes = (blow: Blow, side: 0 | 1): boolean =>
  blow === "both" || (blow === "right") === (side === 1);

/** From the moment that the harm is done until the hammers are down. */
export const IMPACT_SECONDS = 0.1;
/** They stay down until the first, and are back beside it by the second. */
const [HOLDS_SECONDS, BACK_SECONDS] = [0.42, 1.2];

/** Where a blow lands: metres to the right and ahead of the middle, and over the ground. */
export interface Target {
  right: number;
  ahead: number;
  high: number;
}

/** What the body adds to how it stands. */
export type Lean = Pick<Pose, "up" | "ahead" | "pitch" | "bow" | "twist" | "nod">;
export const UPRIGHT: Lean = { up: 0, ahead: 0, pitch: 0, bow: 0, twist: 0, nod: 0 };
const RAISED: Lean = { up: 0.05, ahead: -0.08, pitch: -0.05, bow: -0.24, twist: 0, nod: 0.12 };
const STRUCK: Lean = { up: -0.16, ahead: 0.3, pitch: 0.14, bow: 0.5, twist: 0, nod: -0.3 };
/** With one hammer it turns that shoulder back, and then ahead. */
const [TURNS_BACK, TURNS_IN] = [0.3, 0.4];

/** With so much of each hammer up in the air. */
export function raisedLean([left, right]: readonly [number, number]): Lean {
  const share = step(0, 1, Math.max(left, right));
  const twist = TURNS_BACK * (step(0, 1, right) - step(0, 1, left));
  return { ...plus(UPRIGHT, RAISED, share), twist };
}

const sideways = (blow: Blow): number => (blow === "both" ? 0 : blow === "right" ? 1 : -1);
export const struckLean = (blow: Blow): Lean => ({ ...STRUCK, twist: -TURNS_IN * sideways(blow) });

/** One on top of the other, or only a share of that. */
export const plus = (lean: Lean, more: Lean, share = 1): Lean => ({
  up: lean.up + more.up * share,
  ahead: lean.ahead + more.ahead * share,
  pitch: lean.pitch + more.pitch * share,
  bow: lean.bow + more.bow * share,
  twist: lean.twist + more.twist * share,
  nod: lean.nod + more.nod * share,
});

/** So far apart are two hammers that come down together, and one is from the middle. */
const [APART_M, BESIDE_M] = [0.45, 0.1];
/** Its head is further out than the point that is led to the target. */
const [HEAD_OUT_M, HEAD_AHEAD_M] = [0.25, 0.2];
const aside = (blow: Blow): number => (blow === "both" ? APART_M : BESIDE_M);

/** Where the heads of the hammers hit. */
export const hits = (blow: Blow, { right, ahead, high }: Target): Target[] =>
  ([0, 1] as const)
    .filter((side) => strikes(blow, side))
    .map((side) => ({
      right: right + (side === 0 ? -1 : 1) * (aside(blow) + HEAD_OUT_M),
      ahead: ahead + HEAD_AHEAD_M,
      high,
    }));

const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

/** Beside the hood and high above it, where one sees both from above. */
const HIGH = { right: 1.55, ahead: 0, lift: 3.5, out: 1 };
/** On the way there it swings out past this, as an arm does not fold that far. */
const VIA = { right: 2.4, ahead: 1.55, lift: 2.05 };

/** A hammer on its way up, from the ground at 0 to the top at 1. */
export function raised(from: Hammer, side: 0 | 1, up: number, seconds: number): Hammer {
  const t = step(0, 1, up);
  if (t === 0) return from;
  const way = side === 0 ? -1 : 1;
  const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
  // It is heavy, and trembles.
  const tremble = 0.03 * t * Math.sin(seconds * 23 + side * 2);
  return {
    right: a * from.right + b * way * VIA.right + c * way * HIGH.right,
    ahead: a * from.ahead + b * VIA.ahead + c * HIGH.ahead + tremble,
    lift: a * from.lift + b * VIA.lift + c * HIGH.lift,
    turn: from.turn * (1 - t),
    out: Math.max(from.out, t),
  };
}

/** What the hammers swing around, ahead of the middle and over the ground. */
const PIVOT = { ahead: 0.1, high: 1.9 };

/** A hammer on its way down, in an arc over the hood. */
export function falling(from: Hammer, blow: Blow, side: 0 | 1, to: Target, t: number): Hammer {
  const way = side === 0 ? -1 : 1;
  const apart = aside(blow);
  const polar = (ahead: number, lift: number) => {
    const [x, y] = [ahead - PIVOT.ahead, lift - PIVOT.high];
    return { angle: Math.atan2(y, x), far: Math.hypot(x, y) };
  };
  const [top, end] = [polar(from.ahead, from.lift), polar(to.ahead, to.high)];
  // It gets faster all the way.
  const fell = t ** 1.6;
  const angle = lerp(top.angle, end.angle, fell);
  const far = lerp(top.far, end.far, fell);
  return {
    right: lerp(from.right, to.right + way * apart, fell),
    ahead: PIVOT.ahead + far * Math.cos(angle),
    lift: PIVOT.high + far * Math.sin(angle),
    turn: 0,
    out: lerp(from.out, 0.5, fell),
  };
}

/** How much a blow still counts, some seconds after it began to fall. */
export const lasts = (ago: number): number => 1 - step(HOLDS_SECONDS, BACK_SECONDS, ago);

/** Back to where the hammer belongs, over whatever lies there. `left` goes from 1 to 0. */
export function back(struck: Hammer, home: Hammer, left: number): Hammer {
  if (left >= 1) return struck;
  return {
    right: lerp(home.right, struck.right, left),
    ahead: lerp(home.ahead, struck.ahead, left),
    lift: lerp(home.lift, struck.lift, left) + 0.45 * Math.sin(Math.PI * left),
    turn: lerp(home.turn, struck.turn, left),
    out: lerp(home.out, struck.out, left),
  };
}
