/** How a brood carrier goes down: to sit there and become a nest, or because it is dead. */

import { mix } from "../creature/pose.ts";
import { step } from "../joints.ts";
import type { Slope } from "../place.ts";
import type { Pose } from "./pose.ts";
import { HOMES } from "./rig.ts";

/** With its belly on the ground, it is this much lower. */
const SITS_M = 1.24;

/** The feet are pushed away from the body by this much. */
const spread = (by: number) =>
  HOMES.map(({ right, ahead }) => ({ right: right * by, ahead: ahead * by, lift: 0, turn: 0 }));

const level = { side: 0, ahead: 0, pitch: 0, roll: 0, climb: 0, bank: 0, look: 0 };
const SEATED: Pose = {
  ...level,
  up: -SITS_M,
  sac: { high: -0.12, pitch: 0, roll: 0 },
  nod: 0.3,
  feet: spread(1.16),
};

/** Its belly touches the ground after the first, and the sac has come to rest after the second. */
const [DOWN_SECONDS, RESTS_SECONDS] = [1.2, 1];
export const SITS_SECONDS = DOWN_SECONDS + RESTS_SECONDS;

/** From then on the sac empties into the nest, down to this, and gets wide by it. */
const [EMPTIES_AFTER, EMPTY_AFTER, EMPTY] = [SITS_SECONDS, SITS_SECONDS + 5, -0.6];

/** Slow at first, and with all of its weight at the end. */
const sinks = (t: number): number => Math.min(1, Math.max(0, t)) ** 1.7;

/** The pose by the seconds since it began to sit down. */
export function seated(from: Pose, slope: Slope): (age: number) => Pose {
  const seat = { ...SEATED, ...slope };
  return (age) => {
    const pose = mix(from, seat, sinks(age / DOWN_SECONDS));
    const t = Math.min(1, Math.max(0, (age - DOWN_SECONDS) / RESTS_SECONDS));
    const wobble = -0.13 * Math.sin(3 * Math.PI * t) * (1 - t) ** 2;
    const emptied = (EMPTY - seat.sac.high) * step(EMPTIES_AFTER, EMPTY_AFTER, age);
    return { ...pose, sac: { ...pose.sac, high: pose.sac.high + wobble + emptied } };
  };
}

const KNEELS: Pose = {
  ...level,
  up: -0.45,
  pitch: 0.16,
  sac: { high: 0.05, pitch: 0.12, roll: 0 },
  nod: 0.45,
  feet: spread(1.02),
};
/** To the right. */
const LIES: Pose = {
  ...level,
  up: -SITS_M,
  side: 0.1,
  pitch: 0.05,
  roll: 0.1,
  sac: { high: -0.44, pitch: -0.14, roll: 0.2 },
  nod: 0.35,
  look: 0.25,
  feet: spread(1.2),
};
const mirrored = ({ side, roll, look, sac, ...p }: Pose): Pose => ({
  ...p,
  side: -side,
  roll: -roll,
  look: -look,
  sac: { ...sac, roll: -sac.roll },
});
const WAYS = [LIES, mirrored(LIES)];

/** Its front gives way first, then all of it, and then the sac goes slack. */
const [GIVES_SECONDS, FALLS_SECONDS, EMPTIES_SECONDS] = [0.5, 1.1, 2.6];
export const DEATH_SECONDS = EMPTIES_SECONDS;

/** The pose by the seconds since it was hit for the last time. */
export function fallen(from: Pose, id: number, slope: Slope): (age: number) => Pose {
  const way = { ...(WAYS[id % WAYS.length] ?? LIES), ...slope };
  const kneels = { ...KNEELS, climb: from.climb, bank: from.bank, feet: from.feet };
  return (age) => {
    const gives = step(0, GIVES_SECONDS, age);
    const fell = sinks((age - 0.2) / (FALLS_SECONDS - 0.2));
    const pose = mix(mix(from, kneels, gives), way, fell);
    const empty = step(0.7 * FALLS_SECONDS, EMPTIES_SECONDS, age);
    return {
      ...pose,
      sac: { ...pose.sac, high: from.sac.high * (1 - gives) + way.sac.high * empty },
    };
  };
}
