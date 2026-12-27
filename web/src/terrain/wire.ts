/**
 * Where the coils of wire lie. As with low walls, the page goes by the cells that
 * a player knows. Wire is about two of them deep, so each row across it gets one
 * piece, in the middle of its cells and along the line through those beside it.
 */

import type { Area, TerrainField } from "./field.ts";
import { List } from "./list.ts";
import { hash } from "./noise.ts";
import { Surface } from "./surface.ts";

/** Stakes with one coil, finished, driven over, and with an end that was blown off. */
export const WIRE_LOOKS = ["begun", "whole", "flat", "torn"] as const;
export type WireLook = (typeof WIRE_LOOKS)[number];
/** Copies of a piece that is one metre long, as one 4x4 matrix each. */
export type WireMesh = Record<WireLook, Float32Array<ArrayBuffer>>;

const LOOK_OF: Readonly<Record<number, WireLook>> = {
  [Surface.Wire1]: "begun",
  [Surface.Wire2]: "whole",
  [Surface.FlatWire]: "flat",
};
export const isWire = (surface: number | undefined): boolean =>
  surface !== undefined && surface >= Surface.Wire1 && surface <= Surface.FlatWire;

/** Cells to each side that say which way the wire runs, and where its middle is. */
const REACH = 2;
/** A row across the wire has at most so many cells. More are the wire of a corner. */
const DEEPEST = 4;
/** How much a piece may be turned from the line of the cells, and tilted. */
const [MOST_TURN, MOST_TILT] = [1, 0.8];
/** From the middle to the coils on both sides. */
const ASIDE_M = 0.42;

/** The cells across the wire in one place, and which way it runs there. */
interface Row {
  /** It runs from west to east rather than from north to south. */
  east: boolean;
  /** How far along it is, and where its cells begin and end across. */
  at: number;
  from: number;
  to: number;
}

type Ground = Pick<TerrainField, "size" | "surface" | "heightAt">;

/** Lays out all wire in a part of the map. */
export function layWire(field: Ground, area: Area): WireMesh {
  const lists: Record<WireLook, List> = {
    begun: new List(),
    whole: new List(),
    flat: new List(),
    torn: new List(),
  };
  const wire = new Wire(field);
  const { size, surface } = field;
  for (let z = Math.max(0, area.z0); z < Math.min(size, area.z1); z++) {
    for (let x = Math.max(0, area.x0); x < Math.min(size, area.x1); x++) {
      const row = isWire(surface[z * size + x]) ? wire.rowFrom(x, z) : undefined;
      if (row) lists[wire.lookOf(row)].push(...wire.place(row));
    }
  }
  const { begun, whole, flat, torn } = lists;
  return {
    begun: begun.floats(),
    whole: whole.floats(),
    flat: flat.floats(),
    torn: torn.floats(),
  };
}

class Wire {
  readonly #field: Ground;
  readonly #ways = new Map<number, boolean>();

  constructor(field: Ground) {
    this.#field = field;
  }

  #surface(x: number, z: number): number | undefined {
    const { size, surface } = this.#field;
    return x < 0 || z < 0 || x >= size || z >= size ? undefined : surface[z * size + x];
  }

  /** Whether the wire around a cell reaches further from west to east. */
  #runsEast(x: number, z: number): boolean {
    const cell = z * this.#field.size + x;
    const known = this.#ways.get(cell);
    if (known !== undefined) return known;
    let [count, sx, sz, sxx, szz] = [0, 0, 0, 0, 0];
    for (let dz = -REACH; dz <= REACH; dz++) {
      for (let dx = -REACH; dx <= REACH; dx++) {
        if (!isWire(this.#surface(x + dx, z + dz))) continue;
        count++;
        sx += dx;
        sz += dz;
        sxx += dx * dx;
        szz += dz * dz;
      }
    }
    const runs = sxx - (sx * sx) / count >= szz - (sz * sz) / count;
    this.#ways.set(cell, runs);
    return runs;
  }

  /** Whether there is wire at a place that runs the given way. */
  #has(east: boolean, at: number, across: number): boolean {
    const [x, z] = east ? [at, across] : [across, at];
    return isWire(this.#surface(x, z)) && this.#runsEast(x, z) === east;
  }

  /** The row that begins in a cell, if one does. */
  rowFrom(x: number, z: number): Row | undefined {
    const east = this.#runsEast(x, z);
    const [at, from] = east ? [x, z] : [z, x];
    let before = 0;
    while (this.#has(east, at, from - before - 1)) before++;
    if (before % DEEPEST !== 0) return undefined;
    return { east, at, from, to: this.#end(east, at, from) };
  }

  #end(east: boolean, at: number, from: number): number {
    let to = from + 1;
    while (to - from < DEEPEST && this.#has(east, at, to)) to++;
    return to;
  }

  /** The middle of the wire further along, if it goes on there. */
  #middle(row: Row, along: number, near: number): number | undefined {
    for (const across of [Math.floor(near), Math.floor(near) - 1, Math.floor(near) + 1]) {
      if (!this.#has(row.east, row.at + along, across)) continue;
      let from = across;
      while (across - from < DEEPEST && this.#has(row.east, row.at + along, from - 1)) from--;
      return (from + this.#end(row.east, row.at + along, from)) / 2;
    }
    return undefined;
  }

  lookOf({ east, at, from, to }: Row): WireLook {
    const looks = Array.from({ length: to - from }, (_, i) => {
      const [x, z] = east ? [at, from + i] : [from + i, at];
      return LOOK_OF[this.#surface(x, z) ?? 0] ?? "whole";
    });
    if (looks.includes("flat")) return "flat";
    if (looks.includes("begun")) return "begun";
    const middle = Math.floor((from + to) / 2);
    const blown = [-1, 1].some((side) => {
      const [x, z] = east ? [at + side, middle] : [middle, at + side];
      return this.#surface(x, z) === Surface.Scorched;
    });
    return blown ? "torn" : "whole";
  }

  /** The matrix for a piece in a row. */
  place(row: Row): number[] {
    const own = (row.from + row.to) / 2;
    // A straight line through the middles, of which the nearest count most.
    let [all, first, second, sum, tilted] = [REACH + 1, 0, 0, 0, 0];
    for (const side of [-1, 1]) {
      let near = own;
      for (let far = 1; far <= REACH; far++) {
        const middle = this.#middle(row, side * far, near);
        if (middle === undefined) break;
        near = middle;
        const weight = REACH + 1 - far;
        all += weight;
        first += weight * side * far;
        second += weight * far * far;
        sum += weight * (middle - own);
        tilted += weight * side * far * (middle - own);
      }
    }
    const spread = all * second - first * first;
    const limited = (value: number, most: number) => Math.min(most, Math.max(-most, value));
    const off = spread > 0 ? limited((sum * second - tilted * first) / spread, 0.5) : 0;
    const turn = spread > 0 ? limited((all * tilted - first * sum) / spread, MOST_TURN) : 0;

    // Along the wire, as long as it is from one row to the next.
    const way = row.east ? [1, turn] : [turn, 1];
    const [wx = 0, wz = 0] = way;
    const middle = [row.at + 0.5, own + off];
    const [x = 0, z = 0] = row.east ? middle : middle.reverse();
    const length = Math.hypot(wx, wz);
    const [ax, az] = [-wz / length, wx / length];
    const height = (dx: number, dz: number) => this.#field.heightAt(x + dx, z + dz);
    const rise = limited(height(wx / 2, wz / 2) - height(-wx / 2, -wz / 2), MOST_TILT);
    const [here, there] = [
      height(-ax * ASIDE_M, -az * ASIDE_M),
      height(ax * ASIDE_M, az * ASIDE_M),
    ];
    const lean = limited((there - here) / (2 * ASIDE_M), MOST_TILT);
    // Turned round, the same piece looks like another one.
    const flip = hash(row.at * 7 + row.from, 91) < 0.5 ? -1 : 1;
    return [
      ...[flip * wx, flip * rise, flip * wz, 0],
      ...[0, 1, 0, 0],
      ...[flip * ax, flip * lean, flip * az, 0],
      ...[x, (here + there) / 2, z, 1],
    ];
  }
}
