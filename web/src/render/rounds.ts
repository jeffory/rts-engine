/** Marks on the ground round units, which close in on them and then follow them. */

import type { Frame } from "../sim/interpolator.ts";
import { isInside, kindIn } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks } from "./ground-marks.ts";

export interface Round {
  x: number;
  z: number;
  radius: number;
  /** In a structure. */
  inside: boolean;
}

/** Between the outermost of them and the ring. */
const ROOM_M = 1.3;
const MOST_M = 10;
/** Whoever is this far from the others does not count. */
const ASTRAY_M = 12;
/** It is not drawn where the ground is this much higher or lower, per metre. */
const STEEP = 0.75;
/** How fast it closes in on them and follows them, and how wide it is at first. */
const EASE_SECONDS = 0.12;
const OPEN = 1.6;

/** One for each unit, however many have to do with it. */
export function roundsFor(
  frame: Frame,
  units: ReadonlySet<number>,
  radiusOf: (kind: number) => number,
): Map<number, Round> {
  const members = new Map<number, number[]>();
  for (let i = 0; units.size > 0 && i < frame.count; i++) {
    const unit = frame.unitIds[i] ?? -1;
    if (!units.has(unit)) continue;
    const known = members.get(unit);
    if (known) known.push(i);
    else members.set(unit, [i]);
  }
  const rounds = new Map<number, Round>();
  for (const [unit, all] of members) {
    const [first = 0] = all;
    const packed = frame.packed[first] ?? 0;
    const [middleX, middleZ] = [median(all, frame.x), median(all, frame.z)];
    const away = (i: number, x: number, z: number) =>
      Math.hypot((frame.x[i] ?? 0) - x, (frame.z[i] ?? 0) - z);
    const together = all.filter((i) => away(i, middleX, middleZ) < ASTRAY_M);
    const [x, z] = [between(together, frame.x), between(together, frame.z)];
    const spread = Math.max(0, ...together.map((i) => away(i, x, z)));
    const radius = Math.min(MOST_M, spread + radiusOf(kindIn(packed)) + ROOM_M);
    rounds.set(unit, { x, z, radius, inside: isInside(packed) });
  }
  return rounds;
}

function median(all: readonly number[], at: Float32Array): number {
  const values = all.map((i) => at[i] ?? 0).sort((a, b) => a - b);
  return values[values.length >> 1] ?? 0;
}

/** Halfway between the two who are furthest apart. */
function between(all: readonly number[], at: Float32Array): number {
  const values = all.map((i) => at[i] ?? 0);
  return (Math.min(...values) + Math.max(...values)) / 2;
}

/** Puts a dash on the ring, `turn` round it from north, in radians. `along` turns the dash. */
export type Put = (turn: number, along: number, length: number) => void;

export interface Figure {
  width: number;
  /** Draws it on a ring of this size. */
  draw(put: Put, radius: number): void;
  /** Also round those in a structure. */
  inside: boolean;
}

export class Rounds {
  readonly #marks: GroundMarks;
  readonly #ground: TerrainField;
  readonly #figure: Figure;
  #units: ReadonlySet<number> = new Set();
  #shown = new Map<number, Round>();

  constructor(ground: TerrainField, figure: Figure) {
    this.#ground = ground;
    this.#figure = figure;
    this.#marks = new GroundMarks(dashShape(), ground, 2048, 0.95);
  }

  get object() {
    return this.#marks.object;
  }

  mark(units: Iterable<number>): void {
    this.#units = new Set(units);
  }

  get units(): ReadonlySet<number> {
    return this.#units;
  }

  /** What is on the ground at this moment, by unit. */
  get shown(): ReadonlyMap<number, Readonly<Round>> {
    return this.#shown;
  }

  update(frame: Frame, radiusOf: (kind: number) => number, seconds: number, hex: number): void {
    const near = 1 - Math.exp(-seconds / EASE_SECONDS);
    const ease = (a: number, b: number) => a + (b - a) * near;
    const shown = new Map<number, Round>();
    this.#marks.start();
    for (const [unit, to] of roundsFor(frame, this.#units, radiusOf)) {
      const from = this.#shown.get(unit) ?? { ...to, radius: OPEN * to.radius };
      const [x, z] = [ease(from.x, to.x), ease(from.z, to.z)];
      const round = { ...to, x, z, radius: ease(from.radius, to.radius) };
      shown.set(unit, round);
      if (!round.inside || this.#figure.inside) this.#draw(round, hex);
    }
    this.#shown = shown;
    this.#marks.finish();
  }

  #draw({ x, z, radius }: Round, hex: number): void {
    const height = (x: number, z: number) => this.#ground.heightAt(x, z);
    const level = height(x, z);
    this.#figure.draw((turn, along, length) => {
      const [atX, atZ] = [x + Math.sin(turn) * radius, z - Math.cos(turn) * radius];
      if (Math.abs(height(atX, atZ) - level) > STEEP * radius) return;
      const heading = turn + along;
      const [dx, dz] = [(Math.sin(heading) * length) / 2, (-Math.cos(heading) * length) / 2];
      // On a slope it takes a longer one to reach the next.
      const rise = height(atX + dx, atZ + dz) - height(atX - dx, atZ - dz);
      this.#marks.add(atX, atZ, heading, this.#figure.width, Math.hypot(length, rise), hex);
    }, radius);
  }
}
