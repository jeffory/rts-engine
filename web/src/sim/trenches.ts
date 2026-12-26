/** Reads what `write_trench` in `crates/sim/src/query.rs` writes. */

import { type Obstacle, obstacleIn } from "./obstacle.ts";

export interface Section {
  /** Its middle, in metres. */
  x: number;
  z: number;
  /** Which way the trench runs, in radians clockwise from north. */
  heading: number;
  /** `blocked` cannot be dug. */
  state: "blocked" | "open" | "done";
  /** Metres it still has to go down. */
  left: number;
  /** Who keeps people from digging here at the moment. */
  obstacle: Obstacle | undefined;
}

/** In words, for each section. */
const WORDS = 5;

export interface Trench {
  /** -1 for a preview. */
  id: number;
  owner: number;
  /** How much of it is dug. Less than 100 while there is work left. */
  percent: number;
  sections: Section[];
}

/** Half the length of a section. */
const HALF_M = 0.5;

/** The nearest point on the middle line of what is to be dug, if one is that close. */
export function nearestOn(
  sections: readonly Section[],
  x: number,
  z: number,
  reach: number,
): [x: number, z: number] | undefined {
  let best: [number, number] | undefined;
  let nearest = reach;
  for (const section of sections) {
    if (section.state !== "open") continue;
    const [east, south] = [Math.sin(section.heading), -Math.cos(section.heading)];
    const along = (x - section.x) * east + (z - section.z) * south;
    const t = Math.min(HALF_M, Math.max(-HALF_M, along));
    const at: [number, number] = [section.x + east * t, section.z + south * t];
    const distance = Math.hypot(at[0] - x, at[1] - z);
    if (distance <= nearest) [nearest, best] = [distance, at];
  }
  return best;
}

export function decodeTrenches(buffer: ArrayBuffer): Trench[] {
  const words = new Int32Array(buffer);
  const trenches: Trench[] = [];
  let at = 0;
  while (at < words.length) {
    const [id = 0, owner = 0, percent = 0, count = 0] = words.subarray(at, at + 4);
    at += 4;
    const sections = Array.from({ length: count }, (_, i): Section => {
      const row = words.subarray(at + WORDS * i, at + WORDS * (i + 1));
      const [x = 0, z = 0, along = 0, left = 0, inTheWay = 0] = row;
      return {
        x: x / 100,
        z: z / 100,
        heading: Math.atan2((along << 16) >> 16, -(along >> 16)),
        state: left < 0 ? "blocked" : left === 0 ? "done" : "open",
        left: Math.max(0, left) / 100,
        obstacle: obstacleIn(inTheWay),
      };
    });
    at += WORDS * count;
    trenches.push({ id, owner, percent, sections });
  }
  return trenches;
}
