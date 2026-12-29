/** Where the ledges in trenches are, as the terrain on the screen has them. */

import { LEDGE_DEEP_M, LEDGE_M, LEDGE_NUMBERS } from "../terrain/timber.ts";

/** The place at the foot of a wall that is closest to someone. */
export interface Foot {
  x: number;
  y: number;
  z: number;
  /** The way from the wall into the trench. */
  outX: number;
  outZ: number;
  /** How far away they are, in metres. */
  away: number;
}

/** A stretch reaches at most this many cells past the one that it was put in. */
const REACH = 2;

interface Stretch {
  chunk: number;
  /** One end, and the way to the other one. */
  x: number;
  y: number;
  z: number;
  alongX: number;
  alongY: number;
  alongZ: number;
  outX: number;
  outZ: number;
}

const cellOf = (x: number, z: number): number => Math.floor(z) * 4096 + Math.floor(x);

export class Ledges {
  /** Goes up whenever some have come or gone. */
  version = 0;
  /** By the cell that the middle is in, and the cells that each chunk has some in. */
  readonly #stretches = new Map<number, Stretch[]>();
  readonly #cells = new Map<number, number[]>();
  /** Those within reach of a cell, for each that somebody has asked about. */
  readonly #around = new Map<number, Stretch[]>();
  readonly #found: Foot[] = [];
  /** Every place that was ever found, to use again. */
  readonly #pool: Foot[] = [];

  clear(): void {
    this.version++;
    this.#stretches.clear();
    this.#cells.clear();
    this.#around.clear();
  }

  /** Takes the place of all that a chunk had before. */
  replace(chunk: number, ledge: Float32Array): void {
    const before = this.#cells.get(chunk) ?? [];
    if (before.length === 0 && ledge.length === 0) return;
    this.version++;
    this.#around.clear();
    for (const cell of before) {
      const others = this.#stretches.get(cell)?.filter((stretch) => stretch.chunk !== chunk) ?? [];
      if (others.length > 0) this.#stretches.set(cell, others);
      else this.#stretches.delete(cell);
    }
    const cells: number[] = [];
    for (let i = 0; i < ledge.length; i += LEDGE_NUMBERS) {
      const [x = 0, y = 0, z = 0, bx = 0, by = 0, bz = 0, outX = 0, outZ = 0] = ledge.subarray(i);
      const [alongX, alongY, alongZ] = [bx - x, by - y, bz - z];
      const stretch = { chunk, x, y, z, alongX, alongY, alongZ, outX, outZ };
      const cell = cellOf((x + bx) / 2, (z + bz) / 2);
      const here = this.#stretches.get(cell);
      if (here) here.push(stretch);
      else this.#stretches.set(cell, [stretch]);
      cells.push(cell);
    }
    this.#cells.set(chunk, cells);
  }

  /**
   * One place for each stretch around a point that has the point in front of it.
   * The list is used again for the next question.
   */
  near(x: number, z: number): readonly Foot[] {
    const found = this.#found;
    found.length = 0;
    if (this.#stretches.size === 0) return found;
    for (const stretch of this.#within(x, z)) {
      const { alongX, alongZ, outX, outZ } = stretch;
      const [dx, dz] = [x - stretch.x, z - stretch.z];
      // A little behind it is where the wall leans over someone who climbs.
      if (dx * outX + dz * outZ < -0.6) continue;
      const t = (dx * alongX + dz * alongZ) / (alongX * alongX + alongZ * alongZ || 1);
      const share = Math.min(1, Math.max(0, t));
      const foot = this.#foot(found.length);
      foot.x = stretch.x + alongX * share;
      foot.y = stretch.y + stretch.alongY * share;
      foot.z = stretch.z + alongZ * share;
      foot.outX = outX;
      foot.outZ = outZ;
      foot.away = Math.sqrt((x - foot.x) ** 2 + (z - foot.z) ** 2);
      found.push(foot);
    }
    return found;
  }

  /** How high the ledge is that a point is above, if there is one. */
  topAt(x: number, z: number): number | undefined {
    const foot = this.near(x, z).find(
      ({ away, x: atX, z: atZ, outX, outZ }) =>
        away < LEDGE_DEEP_M && (x - atX) * outX + (z - atZ) * outZ >= 0,
    );
    return foot && foot.y + LEDGE_M;
  }

  #within(x: number, z: number): readonly Stretch[] {
    const cell = cellOf(x, z);
    let around = this.#around.get(cell);
    if (!around) {
      around = [];
      for (let dz = -REACH; dz <= REACH; dz++) {
        for (let dx = -REACH; dx <= REACH; dx++) {
          around.push(...(this.#stretches.get(cellOf(x + dx, z + dz)) ?? []));
        }
      }
      this.#around.set(cell, around);
    }
    return around;
  }

  #foot(index: number): Foot {
    let foot = this.#pool[index];
    if (!foot) {
      foot = { x: 0, y: 0, z: 0, outX: 0, outZ: 0, away: 0 };
      this.#pool[index] = foot;
    }
    return foot;
  }
}
