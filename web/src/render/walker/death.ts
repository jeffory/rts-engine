/** How a walker becomes a wreck: its legs give way, and then the arm comes down. */

import { mix } from "../creature/pose.ts";
import type { Slope } from "../place.ts";
import { struckAt, swung } from "./arm.ts";
import type { Pose } from "./pose.ts";
import { HOMES } from "./rig.ts";

const [FALLS_SECONDS, ROCKS_SECONDS, ARM_SECONDS] = [0.7, 0.3, 1];
export const DEATH_SECONDS = Math.max(FALLS_SECONDS + ROCKS_SECONDS, ARM_SECONDS);

/** The pose by the seconds since it was hit for the last time. */
export function wrecked(from: Pose, id: number, slope: Slope): (age: number) => Pose {
  // Over the leg that gave way first.
  const [side, end] = [id % 2 === 0 ? 1 : -1, id % 4 < 2 ? 1 : -1];
  const lies: Pose = {
    ...from,
    ...slope,
    up: -0.86,
    side: 0.15 * side,
    ahead: 0.15 * end,
    pitch: 0.09 * end,
    roll: 0.12 * side,
    nod: 0.06,
    raised: -0.12,
    recoil: 0,
    feet: from.feet.map(({ right, ahead, turn }, leg) => {
      // They are pushed out from under it.
      const home = HOMES[leg] ?? { right, ahead };
      return { right: right + 0.12 * home.right, ahead: ahead + 0.12 * home.ahead, lift: 0, turn };
    }),
  };
  // The cab leans with the hull, so the hammer ends a little deeper on one side.
  const down = struckAt({ ahead: 3.9, high: 1.15 });
  return (age) => {
    if (age <= 0) return from;
    const fell = Math.min(1, age / FALLS_SECONDS) ** 2.2;
    const t = Math.min(1, Math.max(0, (age - FALLS_SECONDS) / ROCKS_SECONDS));
    const pose = mix(from, lies, fell);
    return {
      ...pose,
      up: pose.up + 0.05 * Math.sin(Math.PI * t) * (1 - t),
      arm: swung(from.arm, down, Math.min(1, age / ARM_SECONDS) ** 2),
    };
  };
}
