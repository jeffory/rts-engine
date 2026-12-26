/**
 * Shows on the ground where shells land that are fired at a place: a ring round
 * all of them, with dots in it if it is their turn, and a wider one round
 * everything they can hurt.
 */

import * as THREE from "three";
import { type Firing, isAllowed } from "../sim/firing.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks, ringShape } from "./ground-marks.ts";

/**
 * A place may only be aimed at so far. Otherwise shells land there now, or after
 * other orders. They do not while their own side is there, or if they cannot.
 */
export type Mood = "aimed" | "fires" | "later" | "held" | "cannot";

export interface Area {
  x: number;
  z: number;
  /** In metres: how far shells land from the middle, and how far they do harm. */
  spread: number;
  danger: number;
  mood: Mood;
}

/** Two places closer than this are the same one. */
const SAME_M = 1;
const COLOURS: Record<Mood, number> = {
  aimed: 0xf0b040,
  fires: 0xf2ead2,
  later: 0xf2ead2,
  held: 0xe2583a,
  cannot: 0xe2583a,
};
/** The dash and the gap of each ring, and how wide the line is. */
const INNER = { dash: 0.9, gap: 0, wide: 0.16 };
const OUTER = { dash: 1.1, gap: 0.9, wide: 0.16 };
const DOT_M = 0.2;
/** So many square metres for each dot. */
const ROOM_M2 = 1.1;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function moodOf(firing: Firing, aimed: boolean): Mood {
  if (firing.verdict === "own-side") return "held";
  if (!isAllowed(firing)) return "cannot";
  if (aimed) return "aimed";
  return firing.queued ? "later" : "fires";
}

/** What says the most about a place that several units fire at. */
const LOUDEST: readonly Mood[] = ["held", "aimed", "fires", "later", "cannot"];

/** One for each place, however many units fire at it, or are only about to. */
export function areasOf(firings: readonly Firing[], aimed = false): Area[] {
  const areas: Area[] = [];
  const able = firings.filter(isAllowed);
  for (const firing of aimed && able.length > 0 ? able : firings) {
    const { at, spread, danger } = firing;
    const mood = moodOf(firing, aimed);
    const same = areas.find(({ x, z }) => Math.hypot(x - at.x, z - at.z) < SAME_M);
    if (!same) {
      areas.push({ ...at, spread, danger, mood });
      continue;
    }
    if (LOUDEST.indexOf(mood) < LOUDEST.indexOf(same.mood)) same.mood = mood;
    same.spread = Math.max(same.spread, spread);
    same.danger = Math.max(same.danger, danger);
  }
  return areas;
}

export class FireMarks {
  readonly object = new THREE.Group();
  readonly #lines: GroundMarks;
  readonly #dots: GroundMarks;
  #shown: readonly Area[] = [];

  constructor(ground: TerrainField) {
    this.#lines = new GroundMarks(dashShape(), ground, 2048, 0.9);
    this.#dots = new GroundMarks(ringShape(0, 1), ground, 1024, 0.8);
    this.object.add(this.#lines.object, this.#dots.object);
  }

  /** What is on the ground at this moment. */
  get shown(): readonly Area[] {
    return this.#shown;
  }

  show(areas: readonly Area[]): void {
    if (areas.length === 0 && this.#shown.length === 0) return;
    this.#shown = areas;
    this.#lines.start();
    this.#dots.start();
    for (const area of areas) this.#draw(area);
    this.#lines.finish();
    this.#dots.finish();
  }

  #draw({ x, z, spread, danger, mood }: Area): void {
    const hex = COLOURS[mood];
    this.#ring(x, z, spread, INNER, hex);
    if (mood === "cannot") return;
    this.#ring(x, z, danger, OUTER, hex);
    if (mood === "later") return;
    // Spread out evenly, as the seeds of a sunflower are.
    const count = Math.max(3, Math.round((Math.PI * spread ** 2) / ROOM_M2));
    for (let i = 0; i < count; i++) {
      const [far, turn] = [spread * Math.sqrt((i + 0.5) / count) * 0.92, i * GOLDEN];
      this.#dots.add(x + Math.sin(turn) * far, z - Math.cos(turn) * far, 0, DOT_M, DOT_M, hex);
    }
  }

  #ring(x: number, z: number, radius: number, line: typeof INNER, hex: number): void {
    const count = Math.max(8, Math.round((2 * Math.PI * radius) / (line.dash + line.gap)));
    const long = ((2 * Math.PI * radius) / count) * (line.dash / (line.dash + line.gap));
    for (let i = 0; i < count; i++) {
      const turn = (i / count) * 2 * Math.PI;
      const [dx, dz] = [Math.sin(turn) * radius, -Math.cos(turn) * radius];
      this.#lines.add(x + dx, z + dz, turn + Math.PI / 2, line.wide, long * 1.04, hex);
    }
  }
}
