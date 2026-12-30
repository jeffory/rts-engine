/** How a delver falls: its arms give way, then its long body comes down and curls up. */

import { mix } from "../creature/pose.ts";
import { step } from "../joints.ts";
import type { Slope } from "../place.ts";
import { type Bend, type Pose, REST, type Shovel } from "./pose.ts";

const [GIVES_SECONDS, FALLS_SECONDS, ROCKS_SECONDS] = [0.35, 0.95, 0.45];
export const DEATH_SECONDS = FALLS_SECONDS + ROCKS_SECONDS;

const foot = (right: number, ahead: number, turn = 0) => ({ right, ahead, lift: 0, turn });
const shovel = (aside: number, ahead: number, more: Partial<Shovel>): Shovel => {
  return { aside, ahead, high: 0.52, pitch: 0, yaw: 0, roll: 0, out: 0.6, ...more };
};
const bent = (pitch: number, yaw: number, roll = 0): Bend => ({ pitch, yaw, roll });

const KNEELS: Pose = {
  ...REST,
  up: -0.16,
  pitch: 0.1,
  chest: bent(0.22, 0),
  head: bent(0.2, 0),
  shovels: [shovel(1, 1.75, {}), shovel(1, 1.75, {})],
};
/** Flat on its belly, with its front turned to the right. */
const FLAT: Pose = {
  ...REST,
  up: -0.33,
  pitch: -0.02,
  roll: 0.12,
  chest: bent(0.4, 0.3, 0.08),
  head: bent(0.22, 0.25, 0.25),
  rear: bent(0.13, -0.3),
  tail: bent(0.12, -0.4),
  swell: -0.05,
  feet: [
    foot(-1.02, 0.6, -0.4),
    foot(1.0, 0.25, 0.7),
    foot(-1.2, -1.35, -0.5),
    foot(1.05, -1.75, 0.9),
  ],
  shovels: [
    shovel(0.95, 1.95, { yaw: -0.2, high: 0.5 }),
    shovel(1.25, 1.2, { yaw: 0.85, high: 0.5 }),
  ],
};
/** Rolled over to its right side and curled up, as grubs do. */
const CURLED: Pose = {
  ...REST,
  up: -0.33,
  side: 0.15,
  pitch: 0,
  roll: 0.75,
  chest: bent(0.1, 0.4, -0.2),
  head: bent(0.1, 0.45, 0),
  rear: bent(0.42, -0.36, -0.2),
  tail: bent(0.3, -0.5),
  swell: -0.04,
  feet: [
    foot(-0.8, 0.62, -0.3),
    foot(0.98, 0.3, 0.8),
    foot(-0.95, -1.35, -0.4),
    foot(0.85, -1.6, 0.6),
  ],
  shovels: [
    shovel(0.3, 1.9, { yaw: -0.5, high: 0.72, roll: -0.2 }),
    shovel(1.25, 1.1, { yaw: 0.9, high: 0.5 }),
  ],
};

function mirrored(p: Pose): Pose {
  const other = ({ pitch, yaw, roll }: Bend): Bend => ({ pitch, yaw: -yaw, roll: -roll });
  const [a, b, c, d] = p.feet.map(({ right, turn, ...at }) => ({
    ...at,
    right: -right,
    turn: -turn,
  }));
  return {
    ...p,
    ...{ side: -p.side, yaw: -p.yaw, roll: -p.roll },
    ...{ chest: other(p.chest), head: other(p.head), rear: other(p.rear), tail: other(p.tail) },
    feet: [b, a, d, c].flatMap((at) => (at ? [at] : [])),
    shovels: [p.shovels[1], p.shovels[0]],
  };
}
const WAYS = [CURLED, FLAT, mirrored(CURLED), mirrored(FLAT)];

/** The pose by the seconds since it was hit for the last time. */
export function fallen(from: Pose, id: number, slope: Slope): (age: number) => Pose {
  const way = { ...(WAYS[id % WAYS.length] ?? FLAT), ...slope };
  const kneels = { ...KNEELS, climb: from.climb, bank: from.bank, feet: from.feet };
  return (age) => {
    if (age <= 0) return from;
    const gives = step(0, GIVES_SECONDS * 1.5, age);
    const fell = Math.min(1, Math.max(0, age - 0.15) / (FALLS_SECONDS - 0.15)) ** 1.8;
    const pose = mix(mix(from, kneels, gives), way, fell);
    // It is heavy, and rocks once before it lies still.
    const t = Math.min(1, Math.max(0, (age - FALLS_SECONDS) / ROCKS_SECONDS));
    const rocks = Math.sin(2 * Math.PI * t) * (1 - t);
    return { ...pose, up: pose.up + 0.03 * Math.abs(rocks), roll: pose.roll * (1 - 0.06 * rocks) };
  };
}
