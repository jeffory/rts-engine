/** What soldiers do, as poses that depend on time or on the distance gone. */

import { type Changes, type Foot, legsUnder, mix, mixFeet, type Pose, pose } from "./pose.ts";
import type { Rig } from "./rig.ts";

const clamp = (x: number): number => Math.min(1, Math.max(0, x));
const smooth = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
const TURN = 2 * Math.PI;

/** How each one carries what they have. */
export interface Manner {
  /** Brings the weapon to the target when firing. The twist is of the back. */
  aim: readonly [raise: number, across: number, twist: number];
  /** How much further they bend over it while they stand. */
  lean: number;
  /** While running. */
  carry: readonly [raise: number, across: number, heave: number];
  /** The same lying down, where ahead is past the head. */
  prone: readonly [raise: number, across: number, heave: number, back: number];
  /** How it lies under or beside those who fell on their front. */
  dropped: readonly [raise: number, across: number];
  /** Extra room under the chest for what they lie on. */
  thick: number;
  /** How hard a shot kicks. */
  kick: number;
  /** Whether it puts the weapon on its back and digs with a tool. */
  digs: boolean;
  /** Whether a shield is on it. It stays in front of them, and is neither raised nor let go. */
  shielded: boolean;
  /** Whether the weapon has to be set up, and then stands on the ground. */
  setsUp: boolean;
  /** Whether it stands there by itself, beside its carrier. */
  planted: boolean;
  /** How far below that of a rifle the muzzle is when it aims. */
  low: number;
  /** How far it can be held over the head, in metres. */
  over: number;
  /** How far what is on the back reaches past it, in metres. */
  pack: number;
  /** How much further out the arm goes past the hip in a throw from below, in radians. */
  hips: number;
  /** Holds the weapon in the lap: raised, and pointed to the right. */
  sits: readonly [raise: number, across: number];
  /** After how many shots, and from when to when after the last of them, in seconds. */
  reloads?: readonly [shots: number, from: number, to: number];
}

const RIFLE: Manner = {
  aim: [0.55, 0.35, 0.5],
  lean: 0,
  carry: [0.12, 0.1, 0],
  prone: [1.66, 0.88, 0.05, 0],
  dropped: [2.1, 1.2],
  // The magazine.
  thick: 0.08,
  kick: 1,
  digs: false,
  shielded: false,
  setsUp: false,
  planted: false,
  low: 0,
  over: 0.62,
  pack: 0.04,
  hips: 0,
  sits: [1.35, 0.25],
  reloads: [5, 0.3, 1],
};
/** By the name of the model. */
export const MANNERS: Record<string, Manner> = {
  rifleman: RIFLE,
  engineer: { ...RIFLE, digs: true, pack: 0.24 },
  // A heavy gun, held below the shoulder.
  hand: {
    ...RIFLE,
    aim: [0.3, 0.3, 0.45],
    carry: [0.14, 0.05, 0],
    prone: [1.445, 0.75, 0.05, 0],
    dropped: [1.76, 0.85],
    thick: 0.15,
    kick: 1.5,
    low: 0.14,
    over: 0.5,
    pack: 0.36,
    // The frame has joints there.
    hips: 0.22,
  },
  // The rivets are in a box below the gun.
  rigger: { ...RIFLE, digs: true, pack: 0.34, thick: 0.11, hips: 0.15 },
  // The drill points ahead all the time, as the shield is on it.
  driller: {
    ...RIFLE,
    aim: [0.12, 0.24, 0.4],
    lean: 0.2,
    carry: [0.12, 0.16, 0],
    prone: [1.28, 0.64, 0.05, 0],
    dropped: [1.58, 0.75],
    shielded: true,
    hips: 0.2,
    pack: 0.32,
    thick: 0.2,
    kick: 0.6,
    reloads: [Number.POSITIVE_INFINITY, 0, 0],
  },
  launcher: {
    ...RIFLE,
    aim: [0.05, 0.05, 0.12],
    carry: [0.05, 0, 0],
    prone: [1.21, 0.17, 0, 0],
    dropped: [1.3, 0.5],
    kick: 1.3,
    digs: true,
    pack: 0.24,
    over: 0.38,
    sits: [0.75, 0.2],
    reloads: [1, 0.8, 5.2],
  },
  // Nothing is on the back, as the drone carries it.
  minigunner: {
    ...RIFLE,
    aim: [0.3, 0.3, 0.45],
    carry: [0.1, 0.05, 0],
    prone: [1.445, 0.75, 0.05, 0],
    dropped: [1.76, 0.85],
    thick: 0.12,
    kick: 0.5,
    low: 0.14,
    over: 0.8,
    // The belt lasts.
    reloads: [Number.POSITIVE_INFINITY, 0, 0],
    setsUp: true,
  },
  mortar: {
    ...RIFLE,
    aim: [0, 0, 0],
    carry: [0, 0, 0],
    setsUp: true,
    planted: true,
  },
};

/** The last shot somebody fired. */
export interface Shot {
  /** Seconds since then. */
  ago: number;
  /** Where the target was, in radians to the right of straight ahead. */
  side: number;
}
export const NO_SHOT: Shot = { ago: Number.POSITIVE_INFINITY, side: 0 };

export interface Moment {
  shot: Shot;
  /** Runs on while they stay in place, to keep them from freezing. */
  seconds: number;
  /** Whether the gun is set up, for those who can also be without. */
  up?: number;
}

/** The back and the arms cannot turn any further than this. */
const MOST_SIDE = 1.2;

/** Metres that a pair of steps takes at some speed. */
export function strideAt(speed: number): number {
  return lerp(1.35, 2.5, smooth(1.4, 3.6, speed));
}
export const CRAWL_STRIDE = 1;

/** Where a foot is, for a stride that begins as it comes down. */
function stepping(
  phase: number,
  stride: number,
  duty: number,
  lift: number,
  reach: number,
  heel: number,
): Foot {
  const p = phase - Math.floor(phase);
  const ground = stride * duty;
  const front = ground * reach;
  const foot = {
    x: 0,
    ahead: 0,
    lift: 0,
    pitch: 0,
    turn: 0,
    kneeOut: 0.12,
    kneeUp: 0,
    kneeAhead: 1,
  };
  if (p < duty) {
    const s = p / duty;
    foot.ahead = front - ground * s;
    foot.pitch = heel * smooth(0.45, 1, s) - 0.12 * (1 - smooth(0, 0.2, s));
    return foot;
  }
  const s = (p - duty) / (1 - duty);
  // Leaves and meets the ground at the speed at which the ground goes by.
  const pull = -stride * (1 - duty);
  const [s2, s3] = [s * s, s * s * s];
  foot.ahead =
    (2 * s3 - 3 * s2 + 1) * (front - ground) +
    (s3 - 2 * s2 + s) * pull +
    (3 * s2 - 2 * s3) * front +
    (s3 - s2) * pull;
  foot.lift = lift * Math.sin(Math.PI * s ** 0.75) ** 1.3;
  foot.pitch = lerp(heel + 0.25 * Math.sin(Math.PI * clamp(s * 2)), -0.12, smooth(0.15, 0.9, s));
  return foot;
}

/** The phase counts pairs of steps. Those who have just fired keep aiming on the run. */
export function run(rig: Rig, manner: Manner, phase: number, speed: number, shot: Shot): Pose {
  const w = smooth(1.4, 3.6, speed);
  const [stride, duty] = [strideAt(speed), lerp(0.6, 0.37, w)];
  const foot = (offset: number, side: number): Foot => {
    const f = stepping(
      phase + offset,
      stride,
      duty,
      lerp(0.1, 0.36, w),
      lerp(0.5, 0.42, w),
      lerp(0.6, 0.85, w),
    );
    f.x = side * lerp(0.13, 0.1, w);
    f.turn = side * 0.08;
    return f;
  };
  const beat = TURN * (phase - duty / 2);
  const swing = Math.cos(TURN * phase);
  const [raise, across, heave] = manner.carry;
  const p = pose(rig, {
    up: lerp(-0.05, -0.045, w) - lerp(-0.02, 0.05, w) * Math.cos(2 * beat),
    side: -0.025 * Math.cos(beat),
    ahead: lerp(0, 0.04, w),
    pitch: lerp(0.03, 0.12, w),
    yaw: 0.16 * swing,
    roll: 0.05 * Math.cos(beat),
    bend: lerp(0.06, 0.2, w),
    twist: -lerp(0.2, 0.34, w) * swing,
    sway: -0.06 * Math.cos(beat),
    nod: -lerp(0.05, 0.22, w),
    look: 0.14 * swing,
    raise: raise + 0.07 * w * Math.sin(2 * beat),
    across: across + 0.05 * swing,
    heave: heave + 0.02 * w * Math.cos(2 * beat - 0.6),
    left: foot(0, -1),
    right: foot(0.5, 1),
  });
  return aimed(manner, p, shot, 1 - smooth(0.7, 1.3, shot.ago));
}

/** Runs bent over, under fire. */
export function duck(rig: Rig, manner: Manner, phase: number, speed: number, shot: Shot): Pose {
  const p = run(rig, manner, phase, speed, shot);
  p.up -= 0.12;
  p.bend += 0.3;
  p.nod -= 0.25;
  return p;
}

export function stand(rig: Rig, manner: Manner, seconds: number): Pose {
  const breath = Math.sin(seconds * 1.7);
  const weight = Math.sin(seconds * 0.45);
  return pose(rig, {
    up: -0.02 + 0.004 * breath,
    side: 0.03 * weight,
    roll: 0.02 * weight,
    sway: -0.03 * weight,
    bend: 0.03 + 0.012 * breath,
    twist: 0.05 * Math.sin(seconds * 0.31),
    look: 0.45 * Math.sin(seconds * 0.5) * smooth(0.2, 0.8, Math.abs(Math.sin(seconds * 0.23))),
    raise: (manner.setsUp && !manner.planted ? manner.carry[0] : 0) + 0.012 * breath,
  });
}

/** The kick of a shot, from 0 to about 0.8. */
const kickOf = ({ kick }: Manner, { ago }: Shot): number =>
  kick * Math.exp(-ago * 11) * smooth(0, 0.03, ago);

/** Brings the weapon up to the target by some share, and adds the kick of a shot. */
export function aimed(manner: Manner, p: Pose, shot: Shot, share = 1): Pose {
  if (share === 0) return p;
  const kick = kickOf(manner, shot);
  const side = Math.min(MOST_SIDE, Math.max(-MOST_SIDE, shot.side));
  if (manner.planted) {
    // The whole thing turns on its plate. Whoever fires it covers their ears.
    p.across = side * share * p.planted;
    // It turns out of reach.
    p.loose = Math.max(p.loose, smooth(0.05, 0.4, Math.abs(p.across)));
    p.look = 0.3 * side * share;
    p.cover = share * p.planted * smooth(0, 0.1, shot.ago) * (1 - smooth(0.5, 1, shot.ago));
    p.bend += 0.25 * p.cover;
    return p;
  }
  const [raise, across, twist] = manner.aim;
  p.raise = lerp(p.raise, raise, share) + 0.1 * kick;
  p.across = lerp(p.across, across + 0.35 * side, share);
  p.twist = lerp(p.twist, twist + 0.65 * side, share);
  p.look = lerp(p.look, 0.2 * side - 0.85 * twist, share);
  p.back += 0.07 * kick;
  p.bend -= 0.07 * kick;
  p.nod += 0.05 * kick + 0.08 * share;
  return p;
}

/** On its feet, with the weapon at the target. */
export function aim(rig: Rig, manner: Manner, moment: Moment): Pose {
  const { shot } = moment;
  if (manner.planted) return kneel(rig, manner, moment);
  const p = aimed(
    manner,
    pose(rig, {
      up: -0.08,
      ahead: 0.05,
      bend: 0.14,
      left: { ahead: 0.24, x: -0.15, turn: -0.1 },
      right: { ahead: -0.3, x: 0.17, turn: 0.6, pitch: 0.12 },
    }),
    shot,
  );
  // Bending over takes the weapon down with it.
  p.bend += manner.lean;
  p.raise += manner.lean;
  return p;
}

/** Down on the right knee. */
export function knees(rig: Rig): Pose {
  return pose(rig, {
    up: -0.41,
    ahead: -0.03,
    pitch: 0.05,
    bend: 0.1,
    left: { ahead: 0.32, x: -0.17, turn: -0.12, kneeOut: 0.15, kneeUp: 0.4 },
    right: { ahead: -0.8, x: 0.15, turn: 0.15, pitch: 1.05, kneeOut: 0.25, kneeUp: -0.3 },
  });
}

export function kneel(rig: Rig, manner: Manner, { shot, seconds }: Moment): Pose {
  const p = knees(rig);
  p.bend += 0.01 * Math.sin(seconds * 1.7);
  if (manner.planted) {
    p.planted = 1;
    // Within reach of the tube.
    p.ahead = 0.1;
    p.bend += 0.3;
    p.nod = -0.2;
  }
  return aimed(manner, p, shot);
}

function flat(rig: Rig, manner: Manner): Pose {
  const [raise, across, heave, back] = manner.prone;
  // Wide feet stand on their edge.
  const ankles = { lift: rig.astride, pitch: 1.35, kneeUp: -0.25, kneeOut: 1, kneeAhead: 0.15 };
  return pose(rig, {
    up: -rig.middle[1] + 0.2 + manner.thick,
    ahead: -0.3,
    pitch: 1.5,
    bend: -0.2,
    nod: -0.55,
    raise,
    across,
    heave,
    back,
    left: { ...ankles, x: -0.24, ahead: -1.36, turn: -0.5 },
    right: { ...ankles, x: 0.26, ahead: -1.32, turn: 0.6 },
  });
}

/** Down on one knee and bent over, for those who cannot lie flat. */
export function huddle(rig: Rig, manner: Manner, seconds: number): Pose {
  const p = knees(rig);
  const shiver = 0.012 * Math.sin(seconds * 9) * smooth(0.3, 0.9, Math.sin(seconds * 0.9));
  p.up -= 0.03;
  p.pitch = 0.25;
  p.bend = 0.5 + shiver;
  p.nod = 0.35;
  // Pulls the weapon in, or covers the head beside it.
  [p.raise, p.heave, p.back] = [0.35, 0.05, 0.08];
  if (manner.planted) [p.planted, p.cover] = [1, 1];
  return p;
}

/** Pinned: flat on the ground, head down, and a shot now and then. */
export function prone(rig: Rig, manner: Manner, { shot, seconds, up = 0 }: Moment): Pose {
  if (manner.planted) return huddle(rig, manner, seconds);
  const p = behind(rig, manner, up, up);
  const down = smooth(0.2, 0.8, Math.sin(seconds * 1.3));
  p.nod += 0.3 * down;
  p.bend += 0.12 * down;
  // The weapon stays level meanwhile.
  p.raise += 0.12 * down;
  const kick = kickOf(manner, shot);
  p.heave -= 0.05 * kick;
  p.ahead -= 0.025 * kick;
  return p;
}

/** Where a gun stands on an edge: metres from its gunner, and above their feet. */
export interface Edge {
  right: number;
  ahead: number;
  high: number;
}

/** Like `edge_cm` in `crates/sim/src/cover.rs`, but for the ground as it is drawn. */
const [LEAST_EDGE_M, EDGE_REACH_M, LOOKS_EVERY_M] = [0.45, 1.6, 0.05];
/** So far from the rim the legs of the gun stand on it. */
const ON_EDGE_M = 0.25;

/** Looks for an edge in some direction, in radians to the right of ahead. */
export function findEdge(
  out: Edge,
  ground: (right: number, ahead: number) => number,
  way: number,
): boolean {
  const [sin, cos] = [Math.sin(way), Math.cos(way)];
  for (let far = LOOKS_EVERY_M; far < EDGE_REACH_M; far += LOOKS_EVERY_M) {
    if (ground(sin * far, cos * far) < LEAST_EDGE_M) continue;
    [out.right, out.ahead] = [sin * (far + ON_EDGE_M), cos * (far + ON_EDGE_M)];
    out.high = ground(out.right, out.ahead);
    return out.high >= LEAST_EDGE_M;
  }
  return false;
}

/** Puts something at the rim, below where the gun stands. */
export function rimOf<T extends { right: number; ahead: number }>(out: T, edge: Edge): T {
  const share = 1 - ON_EDGE_M / Math.hypot(edge.right, edge.ahead);
  [out.right, out.ahead] = [edge.right * share, edge.ahead * share];
  return out;
}

/**
 * How someone handles a gun: they lie down behind it, lie there already, stay on
 * their feet because there is no room for that, or stand it on an edge.
 */
export type Stance = "down" | "lying" | "upright" | Edge;

/** Metres from the middle of someone who lies behind a gun to its legs. */
const GUN_AHEAD_M = 0.95;

/** Lies behind a gun that stands on its legs by so much, and folds them out. */
function behind(rig: Rig, manner: Manner, bipod: number, rest: number): Pose {
  return { ...flat(rig, manner), bipod, rest, restAhead: GUN_AHEAD_M };
}

/** A few poses one after the other, each at its own time. */
function through(t: number, ...poses: [at: number, () => Pose][]): Pose {
  const next = poses.findIndex(([at]) => at > t);
  const [after, before] = [poses[next] ?? poses.at(-1), poses[next - 1]];
  if (!after) throw new Error("no poses");
  if (!before || next < 0) return after[1]();
  return mix(before[1](), after[1](), smooth(before[0], after[0], t));
}

/**
 * Sets a gun up, or packs it up when `done` goes back from 1 to 0.
 */
export function mount(
  rig: Rig,
  manner: Manner,
  done: number,
  stance: Stance,
  moment: Moment,
): Pose {
  if (manner.planted) {
    // Down on the knees with it, then the plate goes to the ground, and then
    // the tube is turned until it points the right way.
    const turning =
      0.16 * Math.sin((done - 0.7) * 26) * smooth(0.7, 0.75, done) * (1 - smooth(0.9, 1, done));
    const down = () => ({ ...kneel(rig, manner, moment), planted: 0, across: 0 });
    const p = through(
      done,
      [0, stance === "lying" ? down : () => stand(rig, manner, 0)],
      [0.3, down],
      [0.68, () => kneel(rig, manner, moment)],
    );
    p.across += turning;
    p.look += 1.5 * turning;
    p.bend += 0.12 * smooth(0.65, 0.75, done) * (1 - smooth(0.88, 1, done));
    return p;
  }
  if (typeof stance === "object") return putUp(rig, manner, done, stance, moment);
  const lying = (bipod: number, rest: number) => () => behind(rig, manner, bipod, rest);
  if (stance === "lying") {
    return through(done, [0, lying(0, 0)], [0.45, lying(1, 0)], [0.8, lying(1, 1)]);
  }
  const kneeling = () => {
    const p = knees(rig);
    [p.bend, p.nod, p.raise, p.across] = [0.3, 0.25, 0.35, 0.15];
    return p;
  };
  return through(
    done,
    [0, () => stand(rig, manner, 0)],
    [0.22, kneeling],
    // Folds the legs out.
    [0.5, () => ({ ...kneeling(), bipod: 1 })],
    [0.9, stance === "upright" ? () => man(rig, manner, stance, moment) : lying(1, 1)],
  );
}

/** Behind a gun that is set up. */
export function man(rig: Rig, manner: Manner, stance: Stance, moment: Moment): Pose {
  if (manner.planted) return kneel(rig, manner, moment);
  if (typeof stance === "object") return atEdge(rig, manner, stance, moment);
  if (stance === "upright") return { ...aim(rig, manner, moment), bipod: 1 };
  const p = behind(rig, manner, 1, 1);
  const { shot, seconds } = moment;
  const kick = kickOf(manner, shot);
  p.nod += 0.015 * Math.sin(seconds * 1.7);
  p.back += 0.05 * kick;
  p.ahead -= 0.025 * kick;
  return p;
}

/** Where the legs of the gun are for someone who holds it to the shoulder. */
const shouldered = new WeakMap<Rig, Edge>();
function atShoulder(rig: Rig, manner: Manner): Edge {
  let legs = shouldered.get(rig);
  if (!legs) {
    legs = legsUnder(rig, aim(rig, manner, { shot: NO_SHOT, seconds: 0 }));
    shouldered.set(rig, legs);
  }
  return legs;
}

/** They can shoot over something this high. It is the bank above the ledge in a trench. */
const REACH_M = 1.3;
/** For less than this nobody builds a step. They hold the gun a little higher. */
const LEAST_STEP_M = 0.15;

/** How high a step has to be for someone to see over an edge, in metres. */
export function stepFor({ high }: Edge): number {
  const step = high - REACH_M;
  return step < LEAST_STEP_M ? 0 : step;
}

/** Nobody can go lower than this without lifting their feet. */
const LOWEST_M = 0.4;

/** Moves someone over, feet and all. */
function shift(p: Pose, right: number, ahead: number, up: number): Pose {
  p.side += right;
  p.ahead += ahead;
  p.up += up;
  for (const foot of [p.left, p.right]) {
    foot.x += right;
    foot.ahead += ahead;
    foot.lift += up;
  }
  return p;
}

/** Goes to where the gun is that stands on an edge, and up onto a step for it. */
function goBehind(rig: Rig, manner: Manner, edge: Edge, p: Pose, up: number): Pose {
  const legs = atShoulder(rig, manner);
  [p.restRight, p.restAhead, p.restHigh] = [edge.right, edge.ahead, edge.high];
  return shift(p, edge.right - legs.right, edge.ahead - legs.ahead, up);
}

/** Behind a gun that stands on an edge, however high that is. */
function atEdge(rig: Rig, manner: Manner, edge: Edge, moment: Moment, onStep = 1): Pose {
  const p = aim(rig, manner, moment);
  const step = stepFor(edge);
  const higher = edge.high - step - atShoulder(rig, manner).high;
  const low = Math.min(LOWEST_M, Math.max(0, -higher));
  // Straightens up behind something high, and brings the gun up to it.
  const tall = Math.min(1, Math.max(0, higher) / 0.3);
  p.up += 0.05 * tall;
  p.heave += manner.low * tall;
  const bent = knees(rig);
  p.up -= low;
  p.left = mixFeet(p.left, bent.left, low / LOWEST_M);
  p.right = mixFeet(p.right, bent.right, low / LOWEST_M);
  // There is a wall in front of the knee.
  p.left.ahead -= 0.25 * low;
  [p.bipod, p.rest] = [1, 1];
  return goBehind(rig, manner, edge, p, onStep * step);
}

/** Puts a gun up on an edge, or takes it down again. */
function putUp(rig: Rig, manner: Manner, done: number, edge: Edge, moment: Moment): Pose {
  const there = atEdge(rig, manner, edge, moment, 0);
  const p = mix(stand(rig, manner, 0), there, smooth(0.25, 0.9, done));
  [p.restRight, p.restAhead, p.restHigh] = [edge.right, edge.ahead, edge.high];
  [p.bipod, p.rest] = [smooth(0.4, 0.65, done), smooth(0.6, 0.9, done)];
  // Up onto the step, one foot after the other.
  const step = stepFor(edge);
  p.up += step * smooth(0.15, 0.55, done);
  p.left.lift += step * smooth(0.12, 0.32, done);
  p.right.lift += step * smooth(0.32, 0.55, done);
  return p;
}

/** Head down behind an edge, while the gun stays up there. */
export function shelter(rig: Rig, manner: Manner, edge: Edge, moment: Moment): Pose {
  const { seconds, up = 1 } = moment;
  const step = stepFor(edge) * smooth(0.15, 0.55, up);
  const p = goBehind(rig, manner, edge, huddle(rig, manner, seconds), step);
  [p.bipod, p.rest] = [smooth(0.4, 0.65, up), smooth(0.6, 0.9, up)];
  // Lets go of it, and covers the head instead.
  p.cover = p.rest;
  return p;
}

export function crawl(rig: Rig, manner: Manner, phase: number): Pose {
  if (manner.planted) {
    const p = run(rig, manner, phase * (CRAWL_STRIDE / strideAt(1.5)), 1.5, NO_SHOT);
    p.up -= 0.16;
    p.bend += 0.55;
    p.nod -= 0.3;
    return p;
  }
  const p = flat(rig, manner);
  const swing = Math.cos(TURN * phase);
  const foot = (offset: number, side: number): Foot => {
    const f = stepping(phase + offset, CRAWL_STRIDE, 0.55, 0.05, 0.5, 0);
    f.ahead -= 1.08;
    f.lift += rig.astride;
    f.x = side * (0.25 + 0.14 * smooth(-1.32, -0.82, f.ahead));
    return { ...f, pitch: 1.35, turn: side * 0.6, kneeOut: 1, kneeUp: -0.15, kneeAhead: 0.4 };
  };
  p.left = foot(0, -1);
  p.right = foot(0.5, 1);
  p.yaw = 0.2 * swing;
  p.roll = 0.16 * swing;
  p.twist = -0.34 * swing;
  p.sway = 0;
  p.look = 0.1 * swing;
  p.across += 0.18 * swing;
  // Lifts what is slung below the chest clear of the ground.
  p.back += 0.7 * manner.thick;
  p.up += 0.015 * Math.cos(2 * TURN * phase);
  return p;
}

export const DIG_SECONDS = 1.7;
const STANCE = {
  left: { ahead: 0.24, x: -0.2, turn: -0.2 },
  right: { ahead: -0.22, x: 0.2, turn: 0.45 },
};
/** In, lever, lift, throw and back. */
const SPADEFUL: readonly [at: number, Changes][] = [
  [0, { ...STANCE, up: -0.1, bend: 0.3, twist: 0.1, nod: 0.1, raise: 0.1 }],
  [
    0.2,
    {
      ...STANCE,
      up: -0.26,
      ahead: 0.1,
      pitch: 0.2,
      bend: 0.5,
      twist: 0.2,
      sway: -0.26,
      nod: -0.05,
      raise: -0.12,
      heave: -0.08,
    },
  ],
  [
    0.42,
    {
      ...STANCE,
      up: -0.3,
      ahead: 0.02,
      pitch: 0.2,
      bend: 0.42,
      twist: 0.12,
      sway: -0.2,
      raise: 0.05,
      heave: -0.05,
    },
  ],
  [
    0.66,
    {
      ...STANCE,
      up: -0.07,
      bend: 0.1,
      twist: -0.25,
      sway: 0.1,
      raise: 0.3,
      look: 0.2,
      heave: 0.04,
    },
  ],
  [
    0.8,
    {
      ...STANCE,
      up: -0.05,
      yaw: -0.15,
      bend: 0.12,
      twist: -0.75,
      sway: 0.16,
      raise: 0.42,
      look: 0.35,
      heave: 0.08,
    },
  ],
  [1, { ...STANCE, up: -0.1, bend: 0.3, twist: 0.1, nod: 0.1, raise: 0.1 }],
];

export function dig(rig: Rig, seconds: number): Pose {
  const t = (seconds / DIG_SECONDS) % 1;
  const next = SPADEFUL.findIndex(([at]) => at > t);
  const [before, after] = [SPADEFUL[next - 1], SPADEFUL[next]];
  if (!before || !after) return pose(rig);
  const p = mix(pose(rig, before[1]), pose(rig, after[1]), smooth(before[0], after[0], t));
  return { ...p, tool: 1 };
}

/** Slumping is for a trench, where there is no room to stretch out. */
export const WAYS = ["forward", "back", "side", "slump"] as const;
export type Way = (typeof WAYS)[number];
/** After this many seconds the fallen lie still. */
export const FALL_SECONDS = 1.6;

/** Falls from whatever they were doing. `t` is in seconds since they were hit. */
export function fall(rig: Rig, manner: Manner, start: Pose, wanted: Way, t: number): Pose {
  // A tube cannot be fallen on. It stays standing next to its carrier.
  const way = manner.planted && wanted !== "back" ? "slump" : wanted;
  const { bipod } = start;
  const buckled = {
    ...knees(rig),
    bipod,
    up: -0.36,
    bend: way === "back" ? -0.35 : 0.35,
    raise: 0.1,
  };
  buckled.left = { ...buckled.left, ahead: 0.12, x: -0.2 };
  buckled.right = { ...buckled.right, ahead: -0.6, x: 0.2 };
  const loose = { kneeOut: 0.5, kneeUp: 0.6, kneeAhead: 0.4 };
  let down: Pose;
  if (way === "slump") {
    // Sits down against the wall.
    down = pose(rig, {
      up: -rig.middle[1] + 0.24,
      ahead: -0.3,
      pitch: -0.3,
      bend: 0.5,
      sway: 0.2,
      nod: 0.55,
      raise: -0.1,
      left: { ...loose, x: -0.26, ahead: 0.25, turn: -0.5 },
      right: { ...loose, x: 0.24, ahead: 0.42, pitch: -0.4, turn: 0.5 },
    });
  } else if (way === "back") {
    // On the pack, with the knees still up a little.
    down = pose(rig, {
      up: -rig.middle[1] + 0.32,
      ahead: -0.25,
      pitch: -1.36,
      bend: 0.08,
      nod: -0.2,
      look: 0.5,
      roll: 0.12,
      raise: manner.prone[0] > 1 ? -0.45 : -0.1,
      across: 0.2,
      left: { ...loose, x: -0.32, ahead: 0.32, pitch: -0.5, turn: -0.7 },
      right: { ...loose, x: 0.3, ahead: 0.48, pitch: -1.1, turn: 0.8 },
    });
  } else {
    const side = way === "side" ? 1 : 0;
    const [raise, across] = manner.dropped;
    down = pose(rig, {
      ...flat(rig, manner),
      up: -rig.middle[1] + 0.2 + manner.thick + 0.07 * side,
      bend: 0.06,
      nod: 0.1,
      look: 0.6,
      roll: 0.1 + 0.45 * side,
      twist: 0.2 * side,
      raise,
      across,
      left: {
        x: -0.32,
        ahead: -1.36,
        lift: rig.astride,
        pitch: 1.45,
        turn: -0.7,
        kneeOut: 1,
        kneeUp: -0.2,
        kneeAhead: 0.2,
      },
      right: {
        x: 0.24 + 0.1 * side,
        ahead: -1.12,
        lift: rig.astride,
        pitch: 1.4,
        turn: 0.9,
        kneeOut: 1,
        kneeUp: -0.1,
        kneeAhead: 0.5,
      },
    });
  }
  down.bipod = bipod;
  if (manner.planted) {
    // The weapon stays on the ground, and the hands let go of it.
    for (const p of [buckled, down]) [p.planted, p.loose] = [1, 1];
  }
  const hit = 0.28;
  if (t <= 0) return start;
  if (t < hit) return mix(start, buckled, smooth(0, hit, t));
  // Falls faster and faster, then settles.
  const s = clamp((t - hit) / 0.42);
  const settle =
    t > hit + 0.42 ? 0.035 * Math.exp(-(t - hit - 0.42) * 9) * Math.sin((t - hit - 0.42) * 22) : 0;
  const p = mix(buckled, down, s * s * (1.35 - 0.35 * s));
  return { ...p, up: p.up + Math.abs(settle), bend: p.bend + settle };
}
