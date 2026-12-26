/**
 * What soldiers do on the ledge in a trench, which is half a metre deep. The
 * edge that they look and shoot over is 1.3 m above their feet.
 */

import { aimed, type Edge, type Manner, type Moment, NO_SHOT, stand } from "./moves.ts";
import { legsUnder, mix, type Pose, pose } from "./pose.ts";
import type { Rig } from "./rig.ts";

/** How high the bank is above the ledge, in metres. */
export const EDGE_M = 1.3;

const clamp = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** The more they lean forward, the more the weapon has to come up to stay level. */
const LEAN = 0.14;

/** Close to the wall, with the weapon over the edge. Under fire they make themselves smaller. */
export function brace(rig: Rig, manner: Manner, { shot, seconds }: Moment, low = false): Pose {
  const p = aimed(
    manner,
    pose(rig, {
      up: low ? -0.12 : -0.03,
      ahead: 0.05,
      bend: LEAN,
      left: { ahead: 0.03, x: -0.19, turn: -0.45 },
      right: { ahead: -0.07, x: 0.2, turn: 0.8 },
    }),
    shot,
  );
  const breath = 0.01 * Math.sin(seconds * 1.7);
  p.bend += breath;
  p.raise += breath;
  // Whatever is held lower has to come up to the edge.
  p.heave += manner.low * (low ? 1.3 : 1);
  return p;
}

/** Folds the legs of a gun out and brings it up over the edge, or takes it down again. */
export function mount(rig: Rig, manner: Manner, done: number, moment: Moment, low = false): Pose {
  const p = mix(watch(rig, manner, 0), brace(rig, manner, moment, low), smooth(0.45, 0.95, done));
  p.bipod = smooth(0.15, 0.5, done);
  // Looks at what the hands do.
  p.nod += 0.4 * smooth(0.05, 0.2, done) * smooth(0.65, 0.45, done);
  return p;
}

/** So much higher or lower than usual a gun can be held to stand on the bank, in metres. */
const GIVES_M = 0.4;
const legs = new WeakMap<Rig, Edge>();

/** Finds out whether a gun would stand on the bank, where its gunner holds it anyway. */
export function findBank(
  out: Edge,
  rig: Rig,
  manner: Manner,
  ground: (right: number, ahead: number) => number,
): boolean {
  let held = legs.get(rig);
  if (!held) {
    held = legsUnder(rig, brace(rig, manner, { shot: NO_SHOT, seconds: 0 }));
    legs.set(rig, held);
  }
  [out.right, out.ahead] = [held.right, held.ahead];
  out.high = ground(held.right, held.ahead);
  return Math.abs(out.high - held.high) < GIVES_M;
}

/**
 * Stands a gun on the bank, as far as it is set up. It stays where it is and
 * points where it did while its gunner has `turned` by some angle to duck.
 */
export function restOn(p: Pose, bank: Edge, turned: number, done: number): Pose {
  const [sin, cos] = [Math.sin(turned), Math.cos(turned)];
  p.restRight = bank.right * cos - bank.ahead * sin;
  p.restAhead = bank.ahead * cos + bank.right * sin;
  [p.restHigh, p.restAcross] = [bank.high, -turned];
  p.rest = smooth(0.6, 0.95, done);
  return p;
}

/** Looks out over the edge. */
export function watch(rig: Rig, manner: Manner, seconds: number): Pose {
  const p = stand(rig, manner, seconds);
  p.left.ahead = 0.03;
  p.right.ahead = -0.05;
  return p;
}

/** Down behind the edge, facing along the wall. */
export function crouch(rig: Rig, _manner: Manner, seconds: number): Pose {
  const knee = { kneeOut: 0.55, kneeUp: 0.3 };
  return pose(rig, {
    up: -0.62,
    ahead: -0.04,
    pitch: 0.22,
    bend: 0.42 + 0.015 * Math.sin(seconds * 1.7),
    twist: 0.15,
    nod: 0.3 + 0.1 * smooth(0.3, 0.9, Math.sin(seconds * 0.8)),
    raise: 0.42,
    across: 0.25,
    back: 0.02,
    left: { ...knee, x: -0.15, ahead: 0.2, turn: -0.2 },
    right: { ...knee, x: 0.16, ahead: -0.25, turn: 0.25, pitch: 0.6 },
  });
}

/** Sits on it and pulls the weapon in, with the legs over the side or along the wall. */
export function sit(rig: Rig, manner: Manner, seconds: number, along: boolean): Pose {
  const shiver = 0.012 * Math.sin(seconds * 9) * smooth(0.3, 0.9, Math.sin(seconds * 0.9));
  const foot = { kneeOut: 0.2, kneeUp: 1, kneeAhead: 0.5, lift: along ? 0 : -0.44 };
  return pose(rig, {
    up: -0.84 - 0.06 * Number(along),
    ahead: along ? -0.2 : manner.pack,
    bend: 0.38 + shiver,
    twist: 0.1,
    nod: 0.5,
    raise: manner.sits[0],
    across: manner.sits[1],
    heave: -0.05,
    left: { ...foot, x: -0.16, ahead: 0.42, turn: -0.15 },
    right: { ...foot, x: 0.17, ahead: along ? 0.28 : 0.38, turn: 0.2 },
  });
}

/** Holds the weapon over the edge and keeps the head below it. */
export function blind(rig: Rig, manner: Manner, { shot }: Moment): Pose {
  const [pitch, bend] = [0.1, 0.25];
  const knee = { kneeOut: 0.8, kneeUp: 0.3 };
  const p = aimed(
    manner,
    pose(rig, {
      up: -0.7,
      pitch,
      bend,
      left: { ...knee, x: -0.2, ahead: 0.14, turn: -0.5, pitch: 0.2 },
      right: { ...knee, x: 0.2, ahead: -0.14, turn: 0.7, pitch: 0.5 },
    }),
    shot,
  );
  p.nod = 0.5;
  p.heave += manner.over;
  p.back += 0.12;
  p.raise += pitch + bend - LEAN;
  return p;
}

/** On the way up, from 0 on the floor to 1 on the ledge. `rise` is how far the body has come. */
export function climb(rig: Rig, manner: Manner, climbed: number, rise: number): Pose {
  // One foot after the other, by way of something half as high.
  const left = 0.5 * smooth(0, 0.2, climbed) + 0.5 * smooth(0.55, 0.72, climbed);
  const right = smooth(0.25, 0.55, climbed);
  const hop = (t: number) => 0.06 * Math.sin(Math.PI * clamp(t));
  const knee = { kneeOut: 0.3, kneeUp: 0.3 };
  const climbing = pose(rig, {
    up: -0.16,
    ahead: 0.06,
    pitch: 0.2,
    bend: 0.35,
    nod: -0.2,
    raise: manner.carry[0],
    across: manner.carry[1],
    left: { ...knee, x: -0.13, ahead: 0.16, lift: left - rise + hop(climbed / 0.2) },
    right: { ...knee, x: 0.13, ahead: 0.05, lift: right - rise + hop((climbed - 0.25) / 0.3) },
  });
  return mix(watch(rig, manner, 0), climbing, smooth(0, 0.25, climbed) * smooth(1, 0.75, climbed));
}
