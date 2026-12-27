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
  /** Metres it still has to go down, or up. */
  left: number;
  /** Who keeps people from digging here at the moment. */
  obstacle: Obstacle | undefined;
}

/** In words, for each trench and for each section. */
const HEAD = 5;
const WORDS = 5;

export interface Trench {
  /** -1 for a preview. */
  id: number;
  /** -1 if it came with the map and nobody has worked on it. */
  owner: number;
  /** It was finished once, and is damaged now. */
  finished: boolean;
  /** It is a low wall, wire, or mines. Otherwise it is a trench. */
  wall: boolean;
  wire: boolean;
  mines: boolean;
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

/**
 * What a player has to dig: plans, and of damaged trenches only the damage. One
 * that came with the map is somebody's from the moment they begin to mend it.
 */
export function toDigBy(trenches: readonly Trench[], player: number): Trench[] {
  const own = trenches.filter(({ owner }) => owner === player);
  return own.map((trench) => {
    const { finished, sections } = trench;
    return finished ? { ...trench, sections: sections.filter((s) => s.state === "open") } : trench;
  });
}

/** How far from the middle of a section a click still means it. */
const CLICK_M = 1.8;

/** The first trench that has something to dig at a point on the ground. */
export function trenchAt(trenches: readonly Trench[], x: number, z: number): Trench | undefined {
  const near = (s: Section) => s.state === "open" && Math.hypot(s.x - x, s.z - z) < CLICK_M;
  return trenches.find(({ sections }) => sections.some(near));
}

export function decodeTrenches(buffer: ArrayBuffer): Trench[] {
  const words = new Int32Array(buffer);
  const trenches: Trench[] = [];
  let at = 0;
  while (at < words.length) {
    const head = words.subarray(at, at + HEAD);
    const [id = 0, owner = 0, state = 0, percent = 0, count = 0] = head;
    at += HEAD;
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
    const is = (flag: number) => (state & flag) !== 0;
    const marks = { finished: is(1), wall: is(2), wire: is(4), mines: is(8) };
    trenches.push({ id, owner, ...marks, percent, sections });
  }
  return trenches;
}

/**
 * What a low wall or wire along a line would be, how many metres the player can
 * still plan, and how many a side may have. With mines there is a section for
 * each, and the numbers are how many of them.
 */
export function decodeWallPreview(buffer: ArrayBuffer) {
  const [left = 0, most = 0] = new Int32Array(buffer);
  const [plan] = decodeTrenches(buffer.slice(8));
  return { left, most, sections: plan?.sections ?? [] };
}
