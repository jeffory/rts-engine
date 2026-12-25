/** What creatures do, as poses that depend on time or on the distance gone. */

import { step } from "../joints.ts";
import { ARM_REST, FRONT_REST, HIND_REST, mix, type Pose, REST, type Reach } from "./pose.ts";

const TURN = 2 * Math.PI;
const clamp = (x: number): number => Math.min(1, Math.max(0, x));
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
const wrap = (x: number): number => x - Math.floor(x);
const wave = (x: number): number => Math.sin(x * TURN);

/** Metres on the ground before a tip has to come forward again. */
const TREAD_M = 0.92;

/** Metres for one full round of all limbs. */
export const strideAt = (speed: number): number => 0.95 + 0.13 * speed;

/** One limb of a run. It stands still on the ground for the first part of its round. */
function tread(rest: Reach, at: number, stride: number, longest: number, height: number): Reach {
  const tread = Math.min(longest, stride * 0.62);
  const duty = tread / stride;
  const t = wrap(at);
  const place = (gone: number, lift: number): Reach => ({
    ...rest,
    up: lift,
    ahead: rest.ahead + gone,
    // The ankle goes along, but less far.
    ankleAhead: rest.ankleAhead + 0.35 * gone,
    ankleUp: rest.ankleUp + 0.7 * lift,
  });
  if (t < duty) return place(tread * (0.5 - t / duty), 0);
  const swing = (t - duty) / (1 - duty);
  const over = 0.1 * Math.sin(Math.PI * swing ** 1.5);
  return place(tread * (step(0, 1, swing) - 0.5 + over), height * Math.sin(Math.PI * swing ** 0.8));
}

/** Stands with its tip elsewhere, and with the ankle higher over the body. */
const moved = (rest: Reach, out: number, ahead: number, higher: number): Reach => ({
  ...rest,
  x: rest.x + out,
  ahead: rest.ahead + ahead,
  ankleX: rest.ankleX + 0.4 * out,
  ankleAhead: rest.ankleAhead + 0.4 * ahead,
  ankleUp: rest.ankleUp + higher,
});

/** How low it runs, and how it then puts its limbs. */
const LOW_M = 0.42;
const LOW = {
  arm: moved(ARM_REST, 0.04, 0.34, 0.3),
  front: moved(FRONT_REST, 0.14, 0.08, 0.3),
  hind: moved(HIND_REST, 0.2, -0.16, 0.3),
};

/**
 * Like a spider: low, level, three limbs at a time, and the blades stab the
 * ground. `lean` is how hard it turns, from -1 to 1, to the right if positive.
 */
export function run(phase: number, speed: number, lean = 0): Pose {
  const fast = step(1, 6, speed);
  const stride = strideAt(speed);
  const lift = lerp(0.15, 0.29, fast);
  const leg = (rest: Reach, start: number, higher = 1) =>
    tread(rest, phase - start, stride, TREAD_M, lift * higher);
  return {
    ...REST,
    up: -LOW_M + 0.025 * Math.cos(phase * 2 * TURN),
    side: 0.025 * wave(phase),
    pitch: 0.07,
    roll: lean * 0.1 + 0.05 * wave(phase + 0.1),
    yaw: lean * 0.08 + 0.06 * wave(phase + 0.25),
    // The hood stays level while the body rocks below it.
    nod: -0.05 + 0.025 * Math.cos((phase * 2 + 0.2) * TURN),
    look: lean * 0.12 - 0.05 * wave(phase + 0.25),
    tip: -0.05 * wave(phase + 0.05),
    arms: [leg(LOW.arm, 0, 1.5), leg(LOW.arm, 0.5, 1.5)],
    front: [leg(LOW.front, 0.5), leg(LOW.front, 0)],
    hind: [leg(LOW.hind, 0), leg(LOW.hind, 0.5)],
  };
}

/** Waiting, on all six. It looks about, and feels the ground with its blades. */
export function wait(time: number): Pose {
  const breath = wave(time * 0.42);
  const look =
    0.5 * step(0.35, 0.9, wave(time * 0.13)) - 0.5 * step(0.35, 0.9, wave(time * 0.13 + 0.47));
  const feel = (side: 0 | 1): Reach => {
    const rest = moved(ARM_REST, 0, 0.14, 0.14);
    const t = wrap(time * 0.19 + side * 0.5) / 0.2;
    if (t > 1) return rest;
    // Up and forward, then drawn back over the ground.
    const drawn = t < 0.45 ? step(0, 0.45, t) : 1 - step(0.45, 1, t);
    const lift = 0.3 * Math.sin(Math.PI * clamp(t / 0.45));
    return {
      ...rest,
      ahead: rest.ahead + 0.24 * drawn,
      up: rest.up + lift,
      ankleUp: rest.ankleUp + 0.6 * lift,
    };
  };
  const leg = (rest: Reach, ahead: number) => moved(rest, 0.05, ahead, 0.14);
  return {
    ...REST,
    up: -0.2 + 0.02 * breath,
    side: 0.04 * wave(time * 0.11),
    pitch: 0.03 + 0.012 * breath,
    yaw: 0.35 * look,
    nod: 0.05 * wave(time * 0.21) - 0.02 * breath,
    look: 0.3 * look,
    arms: [feel(0), feel(1)],
    front: [leg(FRONT_REST, 0.06), leg(FRONT_REST, -0.04)],
    hind: [leg(HIND_REST, -0.03), leg(HIND_REST, -0.08)],
  };
}

const reach = (
  x: number,
  up: number,
  ahead: number,
  ankleX: number,
  ankleUp: number,
  ankleAhead: number,
): Reach => {
  return { x, up, ahead, ankleX, ankleUp, ankleAhead, planted: 0 };
};
/** Blades up in front, ready to come down. */
const RAISED = reach(0.42, 1.95, 1.5, 0.56, 1.62, 0.44);

/** Next to somebody: reared up, blades high, and the dark under the hood in view. */
export function threaten(time: number): Pose {
  const sway = wave(time * 0.7);
  const up = (side: 0 | 1): Reach => ({
    ...RAISED,
    up: RAISED.up + 0.06 * wave(time * 0.9 + side * 0.4),
    x: RAISED.x + 0.05 * sway,
  });
  return {
    ...REST,
    up: -0.14 + 0.02 * wave(time * 1.4),
    pitch: -0.2,
    side: 0.05 * sway,
    nod: -0.1 + 0.03 * wave(time * 1.4 + 0.3),
    tip: 0.05 * wave(time * 0.35),
    arms: [up(0), up(1)],
    // The middle legs go forward to carry what the blades no longer do.
    front: [moved(FRONT_REST, 0.02, 0.4, 0.14), moved(FRONT_REST, 0.02, 0.34, 0.14)],
    hind: [moved(HIND_REST, 0.12, -0.05, 0.14), moved(HIND_REST, 0.12, -0.1, 0.14)],
  };
}

/** The way of a blade: seconds after the blow began, and where it is by then. */
const SLASH: readonly [number, Reach][] = [
  [0.09, reach(0.62, 2.72, 0.7, 0.58, 1.68, 0.3)],
  [0.14, reach(0.44, 1.75, 1.66, 0.52, 1.62, 0.52)],
  [0.19, reach(0.12, 0.42, 1.68, 0.4, 1.2, 0.76)],
  [0.27, reach(-0.14, 0.05, 1.3, 0.34, 0.98, 0.7)],
];
export const BLOW_SECONDS = 0.62;
export type Blow = "left" | "right" | "both";
export const BLOWS = ["left", "right", "both"] as const;

/** Strikes from whatever it is doing. `still` is 1 when it stands and 0 at a run. */
export function strike(from: Pose, blow: Blow, ago: number, still: number): Pose {
  if (ago < 0 || ago >= BLOW_SECONDS) return from;
  const swing = (rest: Reach): Reach => {
    let [before, start] = [0, rest];
    for (const [at, there] of SLASH) {
      if (ago < at) return mix(start, there, step(before, at, ago));
      [before, start] = [at, there];
    }
    return mix(start, rest, step(before, BLOW_SECONDS, ago));
  };
  const cock = step(0, 0.09, ago) * (1 - step(0.09, 0.17, ago));
  const hit = step(0.1, 0.19, ago) * (1 - step(0.27, BLOW_SECONDS, ago));
  const turn = blow === "both" ? 0 : blow === "left" ? 1 : -1;
  const hard = lerp(0.35, 1, still);
  return {
    ...from,
    up: from.up + hard * (0.08 * cock - 0.1 * hit),
    ahead: from.ahead + still * (-0.08 * cock + 0.42 * hit),
    pitch: from.pitch + hard * (-0.16 * cock + 0.34 * hit),
    yaw: from.yaw + hard * turn * (-0.12 * cock + 0.2 * hit),
    roll: from.roll + hard * turn * (-0.06 * cock + 0.12 * hit),
    nod: from.nod + hard * (-0.12 * cock + 0.14 * hit),
    arms: [
      blow === "right" ? from.arms[0] : swing(from.arms[0]),
      blow === "left" ? from.arms[1] : swing(from.arms[1]),
    ],
  };
}

export const DEATHS = ["plough", "crumple", "roll", "fold"] as const;
export type Death = (typeof DEATHS)[number];
export const DEATH_SECONDS = 2.6;

/** Lies flat on the ground. Its ankle is `out` and `along` from the middle, near the ground. */
const limp = (out: number, along: number, x: number, ahead: number): Reach => {
  return { x, up: 0.05, ahead, ankleX: out, ankleUp: 0.7, ankleAhead: along, planted: 1 };
};

/** Shot down while running: it ploughs on under its hood and slumps onto one flank. */
const PLOUGHED: Pose = {
  ...REST,
  up: -0.79,
  ahead: 1,
  pitch: 0.24,
  roll: 0.8,
  yaw: 0.3,
  nod: 0.1,
  tip: 0.1,
  arms: [reach(0.15, 0.55, 1.45, 0.62, 1.1, 0.55), limp(0.6, 0.62, 0.95, 1.7)],
  front: [reach(0.5, 0.3, -0.85, 0.8, 1.1, -0.15), limp(0.9, -0.15, 1.5, -1.05)],
  hind: [reach(0.05, 0.45, -1.35, 0.45, 1, -0.55), limp(0.5, -0.7, 0.75, -1.75)],
};
/** Shot down while standing: the legs give way, and it topples to the other side. */
const CRUMPLED: Pose = {
  ...REST,
  up: -0.72,
  roll: -0.95,
  yaw: -0.15,
  nod: 0.12,
  tip: -0.1,
  arms: [limp(0.75, 0.6, 1.5, 1.35), reach(-0.05, 0.4, 0.85, 0.62, 1, 0.5)],
  front: [limp(0.95, 0.1, 1.85, -0.55), reach(0.05, 0.3, -0.1, 0.8, 1, 0.15)],
  hind: [limp(0.6, -0.65, 0.9, -1.7), reach(0, 0.35, -0.35, 0.5, 0.95, -0.55)],
};
/** The same in a trench, where the walls hold it up and the legs have no room. */
const FOLDED: Pose = {
  ...CRUMPLED,
  up: -1,
  roll: -0.42,
  tip: -0.05,
  arms: [limp(0.6, 0.6, 0.45, 1.7), limp(0.55, 0.62, 0.05, 1.6)],
  front: [limp(0.72, 0.2, 0.75, -0.9), reach(0, 0.45, 0.2, 0.62, 1.2, -0.25)],
  hind: [limp(0.4, -0.62, 0.3, -1.75), limp(0.45, -0.6, 0.6, -1.65)],
};
/** Thrown over on its back, where the legs fold in as those of a dead spider. */
const ROLLED: Pose = {
  ...REST,
  up: -0.62,
  roll: 2.75,
  pitch: 0.1,
  nod: -0.1,
  arms: [reach(0.05, 0.35, 0.7, 0.6, 0.95, 0.65), reach(-0.1, 0.6, 0.45, 0.62, 1.05, 0.6)],
  front: [reach(0.15, 0.3, 0.1, 0.85, 0.8, 0.05), reach(0, 0.45, -0.1, 0.82, 0.9, 0.1)],
  hind: [reach(0.05, 0.25, -0.45, 0.5, 0.75, -0.6), reach(0.1, 0.5, -0.2, 0.55, 0.85, -0.55)],
};

const twitching = (p: Pose, ago: number, seed: number): Pose => {
  const left = step(0.7, 0.95, ago) * (1 - step(1.4, DEATH_SECONDS - 0.1, ago));
  if (left === 0) return p;
  const jerk = (k: number) => left * Math.max(0, wave(ago * 3.1 + k * 0.37 + seed) - 0.55) * 0.3;
  const one = (limb: Reach, k: number): Reach => {
    return { ...limb, ahead: limb.ahead + jerk(k), up: limb.up + jerk(k) * 0.6 };
  };
  const pair = ([a, b]: readonly [Reach, Reach], k: number): [Reach, Reach] => [
    one(a, k),
    one(b, k + 1),
  ];
  return { ...p, arms: pair(p.arms, 4), front: pair(p.front, 0), hind: pair(p.hind, 2) };
};

/** Falls from whatever it was doing. `side` is 1 or -1, `seed` makes the twitching its own. */
export function die(from: Pose, way: Death, ago: number, side = 1, seed = 0): Pose {
  if (ago <= 0) return from;
  if (way === "plough") {
    const down = step(0, 0.3, ago);
    const p = mix(from, mirrored(PLOUGHED, side), down);
    // The rim of the hood first. The back comes up behind it and slams down.
    const over = Math.sin(Math.PI * clamp(ago / 0.42));
    const slid = 1 - (1 - clamp(ago / 0.75)) ** 2.2;
    const again = 0.05 * Math.sin(Math.PI * clamp((ago - 0.42) / 0.2));
    return twitching(
      {
        ...p,
        ahead: lerp(from.ahead, 1.2, slid),
        pitch: p.pitch + 0.24 * over,
        up: p.up + 0.1 * over + again,
        nod: p.nod - 2 * again,
      },
      ago,
      seed,
    );
  }
  if (way === "crumple" || way === "fold") {
    const down = clamp(ago / 0.36) ** 1.7;
    const p = mix(from, mirrored(way === "fold" ? FOLDED : CRUMPLED, side), down);
    const bounce = 0.06 * Math.sin(Math.PI * clamp((ago - 0.36) / 0.18));
    return twitching({ ...p, up: p.up + bounce, nod: p.nod - 2 * bounce }, ago, seed);
  }
  const over = step(0, 0.52, ago);
  const p = mix(from, mirrored(ROLLED, side), over);
  const hop = 0.62 * Math.sin(Math.PI * clamp(ago / 0.5));
  const rock =
    0.2 * Math.exp(-3.2 * Math.max(0, ago - 0.52)) * Math.sin(Math.max(0, ago - 0.52) * 9);
  return twitching(
    { ...p, up: p.up + hop, side: p.side + side * 0.5 * over, roll: p.roll + rock * side },
    ago,
    seed,
  );
}

/** The same to the other side. */
function mirrored(p: Pose, side: number): Pose {
  if (side > 0) return p;
  const flip = <T>([a, b]: readonly [T, T]): [T, T] => [b, a];
  return {
    ...p,
    side: -p.side,
    yaw: -p.yaw,
    roll: -p.roll,
    look: -p.look,
    tip: -p.tip,
    arms: flip(p.arms),
    front: flip(p.front),
    hind: flip(p.hind),
  };
}
