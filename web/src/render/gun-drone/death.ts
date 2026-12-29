/** How a gun drone is shot down: it turns over, falls, and lies on whatever is below it. */

import type { Crash } from "../figures.ts";
import { type Ground, Landing } from "./landing.ts";
import type { Pose } from "./pose.ts";

/** It jumps a little when it is hit, in metres per second, and then falls like a stone. */
const [JUMPS, GRAVITY] = [0.8, 9.8];
const [LEAST_SECONDS, MOST_SECONDS] = [0.25, 1.4];
/** After it has come down it rocks for so long. */
const ROCKS_SECONDS = 0.5;
/** The dead no longer move after this many seconds. */
export const STILL_AFTER = MOST_SECONDS + ROCKS_SECONDS;
/** The blades stop, and before that one sees them again. */
const [SLOWS_SECONDS, SEEN_SECONDS, TURNS] = [1.1, 0.18, 26];
/** It goes on the way that it flew for so many seconds, and no further than this. */
const [GOES_ON_SECONDS, MOST_M] = [0.3, 1.8];
/** It falls onto nothing that is higher than this below it, as that is the wall of something. */
const WALL_M = 1.6;

export interface Falling {
  /** The pose by the seconds since it was hit for the last time. */
  pose: (age: number) => Pose;
  crash: Crash;
}

/** `goes` is how fast it flew, in metres per second to the right and ahead. */
export function shotDown(
  from: Pose,
  id: number,
  ground: Ground,
  goes: { right: number; ahead: number },
): Falling {
  const [hand, luck] = [id % 2 === 0 ? 1 : -1, ((id * 37) % 100) / 100];
  const most = from.up - WALL_M;
  const speed = Math.hypot(goes.right, goes.ahead);
  const far = Math.min(MOST_M, speed * GOES_ON_SECONDS) / (speed || 1);
  let [right, ahead] = [from.side, from.ahead];
  for (let part = 0.25; part <= 1; part += 0.25) {
    const next = [
      from.side + part * far * goes.right,
      from.ahead + part * far * goes.ahead,
    ] as const;
    if (ground(...next) > most) break;
    [right, ahead] = next;
  }
  // One of three ends on its back, one turns all the way over, and one only spins.
  const over = [Math.PI, 2 * Math.PI, 0][id % 3] ?? 0;
  const below = new Landing(ground, right, ahead, most);
  const lies = below.settle({
    ...from,
    tumble: hand * over,
    spin: -hand * (1.2 + 1.6 * luck),
    pitch: 0,
    roll: 0,
    aside: 0.3 * hand,
    down: 0.3,
    kicks: [0, 0],
    blurred: false,
  });
  const drop = Math.max(0, from.up - lies.up);
  const free = (JUMPS + Math.sqrt(JUMPS ** 2 + 2 * GRAVITY * drop)) / GRAVITY;
  const lands = Math.min(MOST_SECONDS, Math.max(LEAST_SECONDS, free));
  const pose = (age: number): Pose => {
    if (age <= 0) return from;
    const part = Math.min(1, age / lands);
    const turns = part ** 1.5;
    const mix = (of: (pose: Pose) => number, share: number) =>
      of(from) + (of(lies) - of(from)) * share;
    const after = Math.min(1, Math.max(0, age - lands) / ROCKS_SECONDS);
    const rocks = 0.14 * Math.sin(2 * Math.PI * after) * (1 - after) ** 2;
    const reels = 0.5 * Math.sin(Math.PI * part) * hand;
    const slows = Math.min(1, age / SLOWS_SECONDS);
    const now: Pose = {
      up: 0,
      side: mix((p) => p.side, part),
      ahead: mix((p) => p.ahead, part),
      pitch: mix((p) => p.pitch, turns) + reels * (0.6 - luck) + rocks,
      roll: mix((p) => p.roll, turns) + (over === 0 ? reels : 0) - rocks * hand,
      tumble: mix((p) => p.tumble, turns),
      spin: mix((p) => p.spin, turns),
      aside: mix((p) => p.aside, part),
      down: mix((p) => p.down, part),
      kicks: [0, 0],
      turned: from.turned + TURNS * SLOWS_SECONDS * (slows - slows ** 2 / 2),
      blurred: from.blurred && age < SEEN_SECONDS,
    };
    // It jumps off the ground once, and its edge never goes into that on the way.
    const hop = after > 0 && after < 0.5 ? 0.16 * Math.sin(2 * Math.PI * after) : 0;
    const falls = from.up + JUMPS * age - (drop + JUMPS * lands) * part ** 2;
    const high = part < 1 ? falls : lies.up + hop;
    return { ...now, up: after === 1 ? lies.up : Math.max(high, below.clears(now)) };
  };
  return { pose, crash: { after: lands, at: { right: lies.side, ahead: lies.ahead, high: 0 } } };
}
