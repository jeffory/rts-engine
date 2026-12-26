/** How a stiff body lies on its two tracks, and rocks from one rest to the next. */

import type { TerrainField } from "../terrain/field.ts";
import { type Slope, STEEPEST } from "./place.ts";

/** Measured on the ground, in metres. */
export interface Tracks {
  /** From the front of a track to its back. */
  length: number;
  /** From the middle of one track to that of the other. */
  apart: number;
}

/** How something lies, and how high its middle is. */
export interface Rest extends Slope {
  y: number;
}

/** The same for something on the move. */
export interface Ride extends Rest {
  /** How fast it is tipping back, in metres up for each metre, in a second. */
  tipping?: number;
}

/** Places along half a track where the ground is looked at. */
const PLACES = 7;
/** Over this much of both its ends a track curves up, and this far. */
const CURVE_M = 0.9;
const LIFT_M = 0.55;
/**
 * How it lies is mixed with how it would lie a little further back and ahead,
 * in these shares. Otherwise it tips over an edge from one frame to the next.
 */
const SHARES = [1, 2, 3, 2, 1];
const AROUND = (SHARES.length - 1) / 2;
/** The place below the middle of the body. */
const MIDDLE = PLACES + AROUND;

/** How far it tips into a trench that is below one half of its tracks. */
const LEAN = 0.19;
/** The edge of a bank gives way under that, and takes this share of the lift. */
const GIVE = 0.7;
/** Deeper than this below its banks, a trench carries nothing. */
const GAP_M = 0.8;

/** Heights below the two tracks, from the back to the front. */
const left = new Float64Array(2 * MIDDLE + 1);
const right = new Float64Array(2 * MIDDLE + 1);
/** How much of the two tracks hangs over a trench there, from 0 to 1. */
const hangs = new Float64Array(2 * MIDDLE + 1);

/**
 * Lays something down where its weight takes it: on the highest points below
 * its tracks, with its middle between them.
 */
export function lie(
  ground: Pick<TerrainField, "bridged" | "heightAt">,
  { length, apart }: Tracks,
  heading: number,
  x: number,
  z: number,
): Rest {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  const spacing = length / 2 / PLACES;
  const [sideX, sideZ] = [(cos * apart) / 2, (sin * apart) / 2];
  for (let i = 0; i < left.length; i++) {
    const ahead = (i - MIDDLE) * spacing;
    const [px, pz] = [x + ahead * sin, z - ahead * cos];
    const l = ground.bridged(px - sideX, pz - sideZ);
    const r = ground.bridged(px + sideX, pz + sideZ);
    const deep =
      l + r - ground.heightAt(px - sideX, pz - sideZ) - ground.heightAt(px + sideX, pz + sideZ);
    [left[i], right[i], hangs[i]] = [l, r, Math.min(1, Math.max(0, deep / 2 / GAP_M))];
  }

  const rest = { y: 0, climb: 0, bank: 0 };
  const all = SHARES.reduce((sum, share) => sum + share);
  SHARES.forEach((share, i) => {
    const from = i - AROUND;
    const { climb, l, r } = lean(balance(MIDDLE + from, spacing), MIDDLE + from, spacing);
    rest.y += (share / all) * ((l + r) / 2 - climb * from * spacing);
    rest.climb += (share / all) * climb;
    rest.bank += ((share / all) * (r - l)) / apart;
  });
  rest.bank = Math.max(-STEEPEST, Math.min(STEEPEST, rest.bank));
  return rest;
}

/** How something that climbs like this touches the ground. */
interface Touch {
  climb: number;
  /** Height of the middle of the left and the right track. */
  l: number;
  r: number;
  /** How far ahead of their middles they touch it, both added up. */
  ahead: number;
}

/** How far into its curve a track is at a place, from 0 to 1. */
const curved = (k: number, spacing: number) =>
  Math.max(0, (Math.abs(k) - PLACES) * spacing + CURVE_M) / CURVE_M;

function press(middle: number, spacing: number, climb: number): Touch {
  let [l, r, aheadL, aheadR] = [-Infinity, -Infinity, 0, 0];
  for (let k = -PLACES; k <= PLACES; k++) {
    const ahead = k * spacing;
    const under = climb * ahead + LIFT_M * curved(k, spacing) ** 2;
    const onL = (left[middle + k] ?? 0) - under;
    const onR = (right[middle + k] ?? 0) - under;
    if (onL > l) [l, aheadL] = [onL, ahead];
    if (onR > r) [r, aheadR] = [onR, ahead];
  }
  return { climb, l, r, ahead: aheadL + aheadR };
}

/** Finds how it tips neither forwards nor back, which is where it lies lowest. */
function balance(middle: number, spacing: number): Touch {
  // Falling forwards it lands on its front, and the other way round.
  let low = press(middle, spacing, -STEEPEST);
  let high = press(middle, spacing, STEEPEST);
  if (low.ahead <= 0) return low;
  if (high.ahead >= 0) return high;
  let next = low;
  for (let i = 0; i < 16; i++) {
    // On the points that it touches now, it would come to rest like this.
    const gap = low.l + low.r - high.l - high.r - high.ahead * (high.climb - low.climb);
    const turn = gap / (low.ahead - high.ahead);
    const sum = low.l + low.r - low.ahead * turn;
    next = press(middle, spacing, low.climb + turn);
    if (next.l + next.r < sum + 1e-6) break;
    if (next.ahead > 0) low = next;
    else high = next;
  }
  return next;
}

/**
 * A stiff body would cross a trench without a stir. This tips it towards the
 * half that hangs over it.
 */
function lean(on: Touch, middle: number, spacing: number): Touch {
  let [turn, all] = [0, 0];
  for (let k = -PLACES; k <= PLACES; k++) {
    const flat = 1 - Math.min(1, curved(k, spacing) ** 2 * 2);
    turn += flat * k * (hangs[middle + k] ?? 0);
    all += flat * Math.abs(k);
  }
  if (Math.abs(turn) < 1e-9) return on;
  const tipped = press(middle, spacing, on.climb - (LEAN * turn) / all);
  return {
    ...tipped,
    l: tipped.l + GIVE * (on.l - tipped.l),
    r: tipped.r + GIVE * (on.r - tipped.r),
  };
}

/** Most of a change is over after this time. It takes the rattle out. */
const SOFT_SECONDS = 0.05;
/** How often it would rock in a second if nothing held it back, and how much does. */
const ROCKS = 2;
const HELD = 0.28;
/** It rocks in steps no longer than this, so that every computer sees the same. */
const STEP_SECONDS = 1 / 120;
/** The most that it rises or falls in a second, on top of what slopes take. */
const DROP_RATE = 4;
/** The same for how it tilts. */
const TILT_RATE = 1;

/** Goes on from how it lay to how it should lie, without a jump, and rocks a little. */
export function settle(now: Ride, to: Rest, moved: number, seconds: number): void {
  if (seconds <= 0) return;
  const soft = 1 - Math.exp(-seconds / SOFT_SECONDS);
  const towards = (from: number, end: number, most: number) =>
    from + Math.max(-most, Math.min(most, (end - from) * soft));
  now.y = towards(now.y, to.y, 1.2 * moved + DROP_RATE * seconds);
  const most = 0.4 * moved + TILT_RATE * seconds;
  now.bank = towards(now.bank, to.bank, most);
  const steps = Math.ceil(seconds / STEP_SECONDS);
  const [step, pull] = [seconds / steps, 2 * Math.PI * ROCKS];
  const fastest = most / seconds;
  let tipping = now.tipping ?? 0;
  for (let i = 0; i < steps; i++) {
    tipping += ((to.climb - now.climb) * pull - 2 * HELD * tipping) * pull * step;
    tipping = Math.max(-fastest, Math.min(fastest, tipping));
    now.climb += tipping * step;
  }
  now.tipping = tipping;
}
