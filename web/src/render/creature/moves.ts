/** What creatures do, as poses that depend on time or on the distance gone. */

import { step } from "../joints.ts";
import {
  type Arm,
  type Foot,
  FRONT_FOOT,
  HIND_FOOT,
  mix,
  type Pose,
  REST,
  RESTING_ARM,
} from "./pose.ts";

const TURN = 2 * Math.PI;
const clamp = (x: number): number => Math.min(1, Math.max(0, x));
const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;
const wrap = (x: number): number => x - Math.floor(x);
const wave = (x: number): number => Math.sin(x * TURN);

/** Metres on the ground before a foot has to come forward again. */
const TREAD_M = 0.92;

/** Metres for one full round of all limbs. */
export const strideAt = (speed: number): number => 0.95 + 0.13 * speed;

/** One leg of a run. It stands still on the ground for the first part of its round. */
function tread(
  rest: Foot,
  at: number,
  stride: number,
  reach: number,
  height: number,
  shift: number,
): Foot {
  const tread = Math.min(reach, stride * 0.62);
  const duty = tread / stride;
  const t = wrap(at);
  if (t < duty) {
    const gone = t / duty;
    // The heel comes up last.
    return {
      ...rest,
      ahead: rest.ahead + shift + tread * (0.5 - gone),
      pitch: 0.55 * step(0.6, 1, gone),
    };
  }
  const swing = (t - duty) / (1 - duty);
  return {
    ...rest,
    x: rest.x + 0.05 * Math.sin(Math.PI * swing),
    ahead:
      rest.ahead +
      shift +
      tread * (step(0, 1, swing) - 0.5 + 0.08 * Math.sin(Math.PI * swing ** 1.5)),
    lift: height * Math.sin(Math.PI * swing ** 0.8),
    pitch: lerp(0.55, -0.1, step(0, 0.75, swing)) + 0.7 * Math.sin(Math.PI * clamp(swing * 1.6)),
  };
}

const arm = (
  x: number,
  up: number,
  ahead: number,
  wristX: number,
  wristUp: number,
  wristAhead: number,
): Arm => {
  return { x, up, ahead, wristX, wristUp, wristAhead, planted: 0 };
};
/** Blades up in front, ready to come down. */
const RAISED = arm(0.34, 1.42, 1.72, 0.52, 0.98, 1.12);
/**
 * Like an insect: low, level, three limbs at a time, and the blades stab the
 * ground. `lean` is how hard it turns, from -1 to 1, to the right if positive.
 */
export function run(phase: number, speed: number, lean = 0): Pose {
  const fast = step(1, 6, speed);
  const stride = strideAt(speed);
  const lift = lerp(0.12, 0.24, fast);
  const leg = (rest: Foot, start: number, shift: number) =>
    tread({ ...rest, x: rest.x + 0.1 }, phase - start, stride, TREAD_M, lift, shift);
  const stab = (start: number): Arm => {
    const foot = tread(
      { ...FRONT_FOOT, ahead: 1.42, x: 0.42 },
      phase - start,
      stride,
      0.74,
      0.42,
      0,
    );
    const up = foot.lift - 0.03;
    return {
      x: foot.x,
      up,
      ahead: foot.ahead,
      wristX: 0.62,
      wristUp: 0.66 + foot.lift * 0.4,
      wristAhead: 1 + (foot.ahead - 1.42) * 0.3,
      planted: 1,
    };
  };
  return {
    ...REST,
    up: -0.24 + 0.02 * Math.cos(phase * 2 * TURN),
    side: 0.02 * wave(phase),
    pitch: 0.05,
    roll: lean * 0.1 + 0.045 * wave(phase + 0.1),
    yaw: lean * 0.05 + 0.05 * wave(phase + 0.25),
    curve: -lean * 0.2 - 0.12 * wave(phase + 0.25),
    nod: -0.12,
    look: lean * 0.12 - 0.05 * wave(phase + 0.25),
    tail: 0.16,
    tailEnd: 0.12,
    wag: -lean * 0.3 + 0.2 * wave(phase + 0.1),
    wagEnd: -lean * 0.2 + 0.3 * wave(phase - 0.05),
    hind: [leg(HIND_FOOT, 0, 0.12), leg(HIND_FOOT, 0.5, 0.12)],
    front: [leg(FRONT_FOOT, 0.5, 0.04), leg(FRONT_FOOT, 0, 0.04)],
    arms: [stab(0), stab(0.5)],
  };
}

/** Waiting, on the tips of its blades. It looks about, and scrapes the ground. */
export function wait(time: number): Pose {
  const breath = wave(time * 0.42);
  const look =
    0.5 * step(0.35, 0.9, wave(time * 0.13)) - 0.5 * step(0.35, 0.9, wave(time * 0.13 + 0.47));
  const scrape = (side: 0 | 1): Arm => {
    const t = wrap(time * 0.19 + side * 0.5) / 0.2;
    if (t > 1) return { ...RESTING_ARM, planted: 1 };
    // Up and forward, then drawn back over the ground.
    const drawn = t < 0.45 ? step(0, 0.45, t) : 1 - step(0.45, 1, t);
    return {
      ...RESTING_ARM,
      planted: 1,
      ahead: RESTING_ARM.ahead + 0.22 * drawn,
      up: RESTING_ARM.up + 0.2 * Math.sin(Math.PI * clamp(t / 0.45)),
    };
  };
  return {
    ...REST,
    up: -0.06 + 0.016 * breath,
    side: 0.03 * wave(time * 0.11),
    pitch: 0.02 + 0.012 * breath,
    nod: 0.05 + 0.05 * wave(time * 0.21),
    look,
    curve: -look * 0.12,
    tail: 0.04 + 0.05 * wave(time * 0.3),
    wag: 0.22 * wave(time * 0.17),
    wagEnd: 0.3 * wave(time * 0.17 - 0.12),
    arms: [scrape(0), scrape(1)],
  };
}

/** Next to somebody: blades up, weight on the back legs. */
export function threaten(time: number): Pose {
  const sway = wave(time * 0.7);
  const up = (side: 0 | 1): Arm => ({
    ...RAISED,
    up: RAISED.up + 0.05 * wave(time * 0.9 + side * 0.4),
    x: RAISED.x + 0.04 * sway,
  });
  return {
    ...REST,
    up: -0.12 + 0.015 * wave(time * 1.4),
    pitch: -0.14,
    side: 0.04 * sway,
    nod: 0.16,
    tuck: 0.05,
    tail: 0.16,
    tailEnd: 0.15,
    wag: 0.25 * wave(time * 0.6),
    wagEnd: 0.35 * wave(time * 0.6 - 0.15),
    front: [
      { ...FRONT_FOOT, x: FRONT_FOOT.x + 0.08, ahead: FRONT_FOOT.ahead + 0.12 },
      { ...FRONT_FOOT, x: FRONT_FOOT.x + 0.08, ahead: FRONT_FOOT.ahead + 0.06 },
    ],
    arms: [up(0), up(1)],
  };
}

/** The way of a blade: seconds after the blow began, and where it is by then. */
const SLASH: readonly [number, Arm][] = [
  [0.09, arm(0.58, 1.95, 0.86, 0.56, 1.22, 0.98)],
  [0.14, arm(0.44, 1.5, 1.86, 0.5, 1.2, 1.3)],
  [0.19, arm(0.12, 0.42, 1.98, 0.36, 0.86, 1.42)],
  [0.27, arm(-0.16, 0.06, 1.66, 0.3, 0.62, 1.3)],
];
export const BLOW_SECONDS = 0.62;
export type Blow = "left" | "right" | "both";
export const BLOWS = ["left", "right", "both"] as const;

/** Strikes from whatever it is doing. `still` is 1 when it stands and 0 at a run. */
export function strike(from: Pose, blow: Blow, ago: number, still: number): Pose {
  if (ago < 0 || ago >= BLOW_SECONDS) return from;
  const swing = (rest: Arm): Arm => {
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
    up: from.up + hard * (0.1 * cock - 0.1 * hit),
    ahead: from.ahead + still * (-0.08 * cock + 0.42 * hit),
    pitch: from.pitch + hard * (-0.2 * cock + 0.3 * hit),
    yaw: from.yaw + hard * turn * (-0.12 * cock + 0.2 * hit),
    roll: from.roll + hard * turn * (-0.06 * cock + 0.12 * hit),
    tuck: from.tuck + hard * (0.1 * cock - 0.12 * hit),
    nod: from.nod + hard * (0.1 * cock - 0.25 * hit),
    tail: from.tail + hard * (-0.1 * cock + 0.3 * hit),
    tailEnd: from.tailEnd + hard * 0.3 * hit,
    arms: [
      blow === "right" ? from.arms[0] : swing(from.arms[0]),
      blow === "left" ? from.arms[1] : swing(from.arms[1]),
    ],
  };
}

export const DEATHS = ["plough", "crumple", "roll", "fold"] as const;
export type Death = (typeof DEATHS)[number];
export const DEATH_SECONDS = 2.6;

const lying = (
  x: number,
  up: number,
  ahead: number,
  wristX: number,
  wristUp: number,
  wristAhead: number,
): Arm => {
  return { ...arm(x, up, ahead, wristX, wristUp, wristAhead), planted: 1 };
};

/** In the air next to the body, wherever that lies. */
const curled = (rest: Foot, x: number, lift: number, ahead: number): Foot => ({
  ...rest,
  x,
  lift,
  ahead,
  pitch: 0.9,
  held: 1,
});
/** Shot down while running: it ploughs on over its chest and slumps onto one flank. */
const PLOUGHED: Pose = {
  ...REST,
  up: -0.51,
  ahead: 1,
  pitch: 0.04,
  roll: 0.9,
  yaw: 0.25,
  curve: 0.25,
  twist: 0.12,
  nod: 0.15,
  look: 0.35,
  tail: -0.3,
  wag: -0.3,
  tailEnd: -0.15,
  wagEnd: -0.3,
  front: [curled(FRONT_FOOT, 0.62, 0.3, 0.75), curled(FRONT_FOOT, 0.88, 1.52, 0.95)],
  hind: [curled(HIND_FOOT, 0.6, 0.28, -0.75), curled(HIND_FOOT, 0.8, 1.15, -0.8)],
  arms: [lying(-0.1, 0.05, 2.5, 0.35, 0.45, 2), lying(0.75, 0.03, 2.6, 0.95, 0.16, 2)],
};
/** Shot down while standing: the legs give way, and it topples to the other side. */
const CRUMPLED: Pose = {
  ...REST,
  up: -0.5,
  roll: -0.85,
  yaw: -0.15,
  curve: -0.3,
  twist: -0.1,
  nod: 0.2,
  look: -0.45,
  tail: -0.28,
  wag: 0.4,
  tailEnd: -0.1,
  wagEnd: 0.4,
  front: [curled(FRONT_FOOT, 0.85, 1.32, 0.75), curled(FRONT_FOOT, 0.55, 0.42, 0.55)],
  hind: [curled(HIND_FOOT, 0.8, 1.05, -0.95), curled(HIND_FOOT, 0.5, 0.4, -0.35)],
  arms: [lying(0.5, 0.03, 1.85, 0.95, 0.16, 1.35), lying(-0.15, 0.05, 1.7, 0.2, 0.5, 1.2)],
};
/** The same in a trench, where the walls hold it up and the legs have no room. */
const FOLDED: Pose = {
  ...CRUMPLED,
  up: -0.36,
  roll: -0.4,
  curve: -0.2,
  front: [curled(FRONT_FOOT, 0.62, 0.62, 0.9), curled(FRONT_FOOT, 0.45, 0.35, 0.55)],
  hind: [curled(HIND_FOOT, 0.55, 0.52, -0.95), curled(HIND_FOOT, 0.42, 0.32, -0.35)],
  arms: [lying(0.35, 0.03, 1.75, 0.68, 0.16, 1.27), lying(0, 0.04, 1.65, 0.4, 0.4, 1.15)],
};
/** Thrown over on its back, where the legs fold in as those of a dead spider. */
const ROLLED: Pose = {
  ...REST,
  up: -0.48,
  roll: 2.62,
  tuck: -0.1,
  curve: 0.1,
  nod: -0.3,
  look: 0.25,
  tail: -0.2,
  wag: 0.2,
  tailEnd: -0.3,
  wagEnd: 0.3,
  front: [curled(FRONT_FOOT, 0.2, 0.18, 0.5), curled(FRONT_FOOT, 0.34, 0.1, 0.36)],
  hind: [curled(HIND_FOOT, 0.24, 0.16, -0.2), curled(HIND_FOOT, 0.4, 0.02, -0.38)],
  arms: [arm(0.1, 0.12, 0.95, 0.5, 0.36, 1.18), arm(-0.05, 0.3, 1.08, 0.46, 0.4, 1.28)],
};

const twitching = (p: Pose, ago: number, seed: number): Pose => {
  const left = step(0.7, 0.95, ago) * (1 - step(1.4, DEATH_SECONDS - 0.1, ago));
  if (left === 0) return p;
  const jerk = (k: number) => left * Math.max(0, wave(ago * 3.1 + k * 0.37 + seed) - 0.55) * 0.22;
  const legs = (pair: readonly [Foot, Foot], k: number): [Foot, Foot] => [
    { ...pair[0], ahead: pair[0].ahead + jerk(k), lift: pair[0].lift + jerk(k) * 0.6 },
    { ...pair[1], ahead: pair[1].ahead + jerk(k + 1), lift: pair[1].lift + jerk(k + 1) * 0.6 },
  ];
  return { ...p, front: legs(p.front, 0), hind: legs(p.hind, 2), wagEnd: p.wagEnd + jerk(5) * 1.5 };
};

/** Falls from whatever it was doing. `side` is 1 or -1, `seed` makes the twitching its own. */
export function die(from: Pose, way: Death, ago: number, side = 1, seed = 0): Pose {
  if (ago <= 0) return from;
  if (way === "plough") {
    const down = step(0, 0.3, ago);
    const p = mix(from, mirrored(PLOUGHED, side), down);
    // Chest first. The rump comes up behind it and slams down.
    const over = Math.sin(Math.PI * clamp(ago / 0.42));
    const slid = 1 - (1 - clamp(ago / 0.75)) ** 2.2;
    const over2 = 0.05 * Math.sin(Math.PI * clamp((ago - 0.42) / 0.2));
    return twitching(
      {
        ...p,
        ahead: lerp(from.ahead, 1.2, slid),
        pitch: p.pitch + 0.24 * over,
        up: p.up + 0.06 * over + over2,
        tail: p.tail + 0.5 * over,
      },
      ago,
      seed,
    );
  }
  if (way === "crumple" || way === "fold") {
    const down = clamp(ago / 0.36) ** 1.7;
    const p = mix(from, mirrored(way === "fold" ? FOLDED : CRUMPLED, side), down);
    const bounce = 0.06 * Math.sin(Math.PI * clamp((ago - 0.36) / 0.18));
    return twitching(
      { ...p, up: p.up + bounce, nod: p.nod - 1.6 * bounce, tail: p.tail + 3 * bounce },
      ago,
      seed,
    );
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
    curve: -p.curve,
    twist: -p.twist,
    look: -p.look,
    wag: -p.wag,
    wagEnd: -p.wagEnd,
    front: flip(p.front),
    hind: flip(p.hind),
    arms: flip(p.arms),
  };
}
