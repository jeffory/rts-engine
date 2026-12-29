/** How a slinger falls: its thin legs give way on one side, and the tail comes down after it. */

import { mix } from "../creature/pose.ts";
import { step } from "../joints.ts";
import type { Slope } from "../place.ts";
import { type Pose, REST } from "./pose.ts";
import { between, LIMP, type Shape } from "./tail.ts";

const [FALLS_SECONDS, ROCKS_SECONDS, TAIL_SECONDS] = [0.62, 0.3, 1.6];
export const DEATH_SECONDS = 1.6;

const foot = (right: number, ahead: number, lift = 0) => ({ right, ahead, lift, turn: 0 });

/** Onto its right side. The legs below it are pushed out. */
const ASIDE: Pose = {
  ...REST,
  up: -1.33,
  side: 0.3,
  pitch: 0.06,
  roll: 1,
  yaw: 0.2,
  lance: 0,
  limp: 1,
  tail: LIMP,
  feet: [foot(-1.05, 1.2), foot(1.95, 1), foot(-1.2, -1), foot(1.85, -0.95)],
};
/** Onto its belly, with all four legs out. */
const DOWN: Pose = {
  ...REST,
  up: -1.38,
  ahead: 0.25,
  pitch: 0.12,
  roll: 0.12,
  lance: 0,
  limp: 1,
  tail: LIMP,
  feet: [foot(-1.35, 1.1), foot(1.25, 1.35), foot(-1.45, -0.8), foot(1.3, -1.1)],
};

const flipped = (tail: Shape): Shape => tail.map(({ up, aside }) => ({ up, aside: -aside }));
function mirrored(p: Pose): Pose {
  const [a, b, c, d] = p.feet.map((at) => ({ ...at, right: -at.right }));
  const feet = [b, a, d, c].flatMap((at) => (at ? [at] : []));
  return { ...p, side: -p.side, roll: -p.roll, yaw: -p.yaw, tail: flipped(p.tail), feet };
}
const WAYS = [ASIDE, mirrored(ASIDE), DOWN, mirrored(DOWN)];

/** The pose by the seconds since it was hit for the last time. */
export function fallen(from: Pose, id: number, slope: Slope): (age: number) => Pose {
  const way = { ...(WAYS[id % WAYS.length] ?? ASIDE), ...slope, lance: from.lance };
  return (age) => {
    if (age <= 0) return from;
    const fell = Math.min(1, age / FALLS_SECONDS) ** 2;
    const tail = Math.min(1, age / TAIL_SECONDS) ** 2;
    const t = Math.min(1, Math.max(0, (age - FALLS_SECONDS) / ROCKS_SECONDS));
    const pose = mix(from, way, fell);
    return {
      ...pose,
      up: pose.up + 0.06 * Math.sin(Math.PI * t) * (1 - t),
      // It is still up while the body falls, and hits the ground from the root on.
      tail: between(from.tail, way.tail, tail, 0.35),
      limp: step(0, FALLS_SECONDS, age),
      lies: step(0, TAIL_SECONDS, age),
    };
  };
}
