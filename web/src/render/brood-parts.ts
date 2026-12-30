/** What the buildings of the swarm consist of, and how each part comes, breaks and falls. */

import type * as THREE from "three";
import { hash } from "../terrain/noise.ts";
import { basin, bow, bubble, filling } from "./larder-shapes.ts";
import { burrow, rubble, tusk } from "./mouth-shapes.ts";
import type { Shapes } from "./moving-model.ts";

export type BroodKind = "hive" | "nest" | "larder" | "tunnel_mouth";

/** What a file has or is made in code. `like` tells copies apart. */
type Shape = "rib" | "pod" | "open_pod" | "heap" | "bow" | "tusk";

/** One copy of a part in a building. */
export interface Piece {
  shape: Shape;
  /** Where it grows from: degrees around the middle, and metres from there. */
  around: number;
  out: number;
  /** In degrees. It faces the middle, and leans away from it. */
  turn: number;
  leans: number;
  /** Compared to the model, and how much higher than that. */
  size: number;
  tall: number;
  mirrored: boolean;
  /** It breaks at this height of the model, if it does not just burst. */
  breaks?: number;
  /** Which way it falls: along the ring to one side, and so far to the middle. */
  side: 1 | -1;
  inwards: number;
  /** How far one tips over that has burst, as a slope, and how flat it gets. */
  slumps?: number;
  flat?: readonly [x: number, y: number, z: number];
  /** It only goes when all of it does, so many seconds after that began. */
  holds?: number;
  /** How far it bends when the building breathes, in degrees, or how much it swells. */
  breath: number;
  /** How far to the outside it is bent at first, in degrees. */
  opens?: number;
  /** How far on it is then, compared to the others: so that a wave goes around. */
  beat: number;
  /** How light it is at its foot and from its middle up, where it stands in the dark. */
  lit?: readonly [foot: number, rest: number];
}

/** Slime that swells up and bursts, again and again. */
export interface Bubble {
  x: number;
  z: number;
  wide: number;
  /** Seconds from one to the next. */
  every: number;
}

export interface Layout {
  base: "mound" | "bed" | "basin" | "burrow";
  /** How far the base is below its place in the file, in metres. */
  sunk: number;
  /** Where the feet of the pieces are. */
  foot: number;
  /** From the middle to the edge of the base. */
  rim: number;
  /** How high the earth reaches on that edge. */
  heap: number;
  /** When it is all there, while it grows from 0 to 1, and how deep it begins. */
  spreads: number;
  deep: number;
  /** How high it is at first, compared to the end. */
  low?: number;
  pieces: readonly Piece[];
  /** The place of each of them in the order in which they come. */
  order: (piece: number) => number;
  /** How long a piece takes, out of the time for everything. */
  lasts: number;
  /** What lies on a destroyed one comes down by this much. */
  settles: number;
  /** The slime that they come out of, and how high it is. */
  bubbles?: readonly Bubble[];
  slime?: number;
}

/** From -1 to 1, always the same for the same two numbers. */
export const vary = (a: number, b: number) => 2 * hash(a, b) - 1;

const RIBS = 9;
const ribs = Array.from({ length: RIBS }, (_, i): Piece => {
  return {
    shape: "rib",
    around: (360 * (i + 0.5)) / RIBS + 5 * vary(i, 11),
    out: 5.35 + 0.15 * vary(i, 12),
    turn: 7 * vary(i, 13),
    leans: 9 + 3 * vary(i, 14),
    size: 1 + 0.05 * vary(i, 15),
    tall: 1.03 + 0.06 * vary(i, 16),
    mirrored: i % 2 === 1,
    breaks: 3.1 + 0.7 * vary(i, 17),
    side: i % 3 === 0 ? -1 : 1,
    inwards: 34 + 16 * vary(i, 18),
    ...{ breath: 0, beat: 0 },
  };
});

const RING = 11;
const pods = Array.from({ length: RING + 1 }, (_, i): Piece => {
  // The first one is in the middle.
  const open = [1, 3, 5, 8, 10].includes(i);
  return {
    shape: open ? "open_pod" : "pod",
    around: (360 * i) / RING + 3 * vary(i, 21),
    out: i === 0 ? 0 : 2.95 + 0.14 * vary(i, 22),
    turn: 30 * vary(i, 23),
    leans: i === 0 ? 0 : 3 + 3 * vary(i, 24),
    size: (open ? 1.04 : 1.15) + 0.05 * vary(i, 25),
    tall: 1.12 + 0.06 * vary(i, 26),
    mirrored: false,
    side: i % 2 ? -1 : 1,
    inwards: 180 * vary(i, 27),
    slumps: 0.4 + 0.25 * vary(i, 28),
    ...{ breath: 0.013, beat: 2.1 * i },
  };
});

const BOWS = 16;
const cage = Array.from({ length: BOWS }, (_, i): Piece => {
  return {
    shape: "bow",
    around: (360 * (i + 0.5)) / BOWS + 4 * vary(i, 31),
    out: 3.72 + 0.07 * vary(i, 32),
    turn: 5 * vary(i, 33),
    leans: 1.5 * vary(i, 34),
    size: 1,
    tall: 0.98 + 0.05 * vary(i, 36),
    mirrored: false,
    breaks: 1.75 + 0.55 * vary(i, 37),
    side: i % 3 === 0 ? -1 : 1,
    inwards: 40 + 14 * vary(i, 38),
    ...{ breath: 1, beat: (4 * Math.PI * i) / BOWS, opens: 24 },
  };
});
const scrap: Piece = {
  ...{ shape: "heap", around: 0, out: 0, turn: 0, leans: 0, size: 1, tall: 1, mirrored: false },
  ...{ side: 1, inwards: 0, slumps: 0.1, flat: [1.12, 0.5, 1.12], holds: 0.8 },
  ...{ breath: 0.006, beat: 0 },
};

/** Pairs of ribs from the front to the back: where they are, and how large. */
const PAIRS: readonly (readonly [z: number, size: number, foot: number, rest: number])[] = [
  [-2.3, 1, 1, 1],
  [-1.55, 0.91, 0.6, 1],
  [-0.85, 0.82, 0.2, 1],
  [-0.2, 0.74, 0.08, 0.75],
  // Below the edge of the roof.
  [0.4, 0.64, 0.02, 0.34],
];
/** How far the first ones fall towards the middle, or away from it, in degrees. */
const FALLS_IN = [38, -14, 25];
/** From the middle to the foot of the largest. */
const BESIDE_M = 2.32;
const vault = PAIRS.flatMap(([z, size, foot, rest], pair) =>
  ([-1, 1] as const).map((side, k): Piece => {
    const i = 2 * pair + k;
    const x = side * size * BESIDE_M;
    const around = (Math.atan2(x, z) * 180) / Math.PI;
    return {
      ...{ shape: "tusk", around, out: Math.hypot(x, z) },
      // It stands across the way in, and does not face the middle.
      turn: 90 * side - around + 7 * vary(i, 41),
      leans: 2.5 * vary(i, 42),
      size: size * (1 + 0.03 * vary(i, 43)),
      tall: 1 + 0.03 * vary(i, 44),
      mirrored: false,
      breaks: 2.1 + 0.6 * vary(i, 45),
      // The first ones fall into the way, and those behind them onto the heap. Those next to the
      // roof can only fall forwards.
      side: (z < -1 ? -side : side) as 1 | -1,
      inwards:
        (z < -1 ? 1 : -1) * (Math.abs(around) - 90) + (FALLS_IN[pair] ?? 0) + 9 * vary(i, 46),
      ...{ breath: 0, beat: 0, lit: [foot, rest] },
    };
  }),
);

export const LAYOUTS: Readonly<Record<BroodKind, Layout>> = {
  hive: {
    ...{ base: "mound", sunk: 1.9, foot: -0.15, rim: 7.5, heap: 0.35 },
    ...{ spreads: 0.34, deep: 0.95, pieces: ribs, lasts: 0.3, settles: -1 },
    // Those next to each other do not come up one after the other.
    order: (i) => (i * 4) % RIBS,
  },
  nest: {
    ...{ base: "bed", sunk: 1.3, foot: 0.16, rim: 4.1, heap: 0.4 },
    ...{ spreads: 0.36, deep: 0.45, pieces: pods, lasts: 0.3, settles: 0.3 },
    order: (i) => (i === 0 ? 0 : 1 + (((i - 1) * 4) % RING)),
  },
  larder: {
    ...{ base: "basin", sunk: 0, foot: 0.35, rim: 4.1, heap: 0.5 },
    ...{ spreads: 0.24, deep: 0.9, pieces: [scrap, ...cage], lasts: 0.24, settles: -0.1 },
    order: (i) => (i === 0 ? 1.5 : ((i - 1) * 7) % BOWS),
    slime: 0.3,
    bubbles: [
      { x: 1.95, z: 0.9, wide: 0.75, every: 5.1 },
      { x: -1.2, z: 1.9, wide: 0.6, every: 3.7 },
      { x: 0.3, z: 2.35, wide: 0.5, every: 4.3 },
      { x: -2.1, z: -0.7, wide: 0.65, every: 6.1 },
      { x: 1.1, z: -2.0, wide: 0.55, every: 4.7 },
    ],
  },
  tunnel_mouth: {
    ...{ base: "burrow", sunk: 0, foot: 0.1, rim: 3.3, heap: 0.12 },
    ...{ spreads: 0.25, deep: 0, low: 0, pieces: vault, lasts: 0.3, settles: 0 },
    // The largest come last, and never both of a pair at once.
    order: (i) => Math.max(0, vault.length - 1 - i),
  },
};

/** Where to find a shape that a building consists of. */
export function shapeFor(
  name: Shape | Layout["base"],
  like: number,
  file: Shapes,
): THREE.BufferGeometry {
  if (name === "basin") return basin();
  if (name === "bow") return bow(like);
  if (name === "burrow") return burrow();
  if (name === "tusk") return tusk(like);
  const shape = file(name);
  if (!shape) throw new Error(`there is no ${name}`);
  return shape;
}
export { bubble, filling, rubble };
