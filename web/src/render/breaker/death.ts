/** How a breaker falls: onto the front of its hood, or over to one side. */

import { mix } from "../creature/pose.ts";
import { step } from "../joints.ts";
import type { Slope } from "../place.ts";
import { type Hammer, type Pose, REST } from "./pose.ts";
import { HOMES } from "./rig.ts";

/** It gives way at the knees first, and then all of it comes down at once. */
const [GIVES_SECONDS, FALLS_SECONDS, ROCKS_SECONDS] = [0.3, 0.85, 0.35];
export const DEATH_SECONDS = FALLS_SECONDS + ROCKS_SECONDS;

const lies = (right: number, ahead: number, out: number): Hammer => {
  return { right, ahead, lift: 0, turn: 0, out };
};
/** The feet are pushed out from under it. */
const feet = HOMES.map(({ right, ahead }) => {
  return { right: right * 1.35, ahead: ahead + (ahead < -0.1 ? -0.1 : 0.12), lift: 0, turn: 0 };
});

const KNEELS: Pose = {
  ...REST,
  up: -0.3,
  pitch: 0.2,
  bow: 0.25,
  hammers: [lies(-1.85, 0.8, 0.1), lies(1.85, 0.8, 0.1)],
};
const FORWARD: Pose = {
  ...REST,
  up: -0.45,
  ahead: 0.05,
  pitch: 0.45,
  bow: 0.8,
  nod: 0.05,
  feet,
  hammers: [lies(-2.2, 1.75, 0.6), lies(2.0, 2.0, 0.6)],
};
/** To the right. */
const ASIDE: Pose = {
  ...REST,
  up: -0.45,
  side: 0.1,
  pitch: 0.1,
  roll: 0.45,
  bow: 0.2,
  sway: 0.8,
  feet,
  hammers: [lies(0.35, 1.9, 0.5), lies(2.7, 0.75, 0.2)],
};

const other = ([left, right]: readonly [Hammer, Hammer]): [Hammer, Hammer] => [
  { ...right, right: -right.right },
  { ...left, right: -left.right },
];
const mirrored = (p: Pose): Pose => ({
  ...p,
  side: -p.side,
  roll: -p.roll,
  sway: -p.sway,
  hammers: other(p.hammers),
});
const WAYS = [FORWARD, ASIDE, mirrored(ASIDE), FORWARD];

/** A hammer that was high up comes down in an arc, as the arm does not fold that far. */
function swung({ hammers }: Pose, now: Pose, side: 0 | 1): Hammer {
  const [high, hammer] = [hammers[side].lift, now.hammers[side]];
  if (high < 1) return hammer;
  const aside = 0.9 * Math.min(1, high - 1) * Math.sin(Math.PI * (1 - hammer.lift / high));
  return {
    ...hammer,
    right: hammer.right + (side === 0 ? -aside : aside),
    ahead: hammer.ahead + aside,
  };
}

/** The pose by the seconds since it was hit for the last time. */
export function fallen(from: Pose, id: number, slope: Slope): (age: number) => Pose {
  const { climb, bank, back } = from;
  const way = { ...(WAYS[id % WAYS.length] ?? FORWARD), ...slope, back };
  const kneels = { ...KNEELS, climb, bank, back, feet: from.feet };
  return (age) => {
    const gives = step(0, GIVES_SECONDS * 1.6, age);
    const fell = Math.min(
      1,
      Math.max(0, age - GIVES_SECONDS * 0.6) / (FALLS_SECONDS - GIVES_SECONDS * 0.6),
    );
    const pose = mix(mix(from, kneels, gives), way, fell ** 2.2);
    const hammers: [Hammer, Hammer] = [swung(from, pose, 0), swung(from, pose, 1)];
    // It rocks once before it lies still.
    const t = Math.min(1, Math.max(0, (age - FALLS_SECONDS) / ROCKS_SECONDS));
    return { ...pose, hammers, up: pose.up + 0.05 * Math.sin(Math.PI * t) * (1 - t) };
  };
}
