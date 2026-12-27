/** The page's copy of the ground, kept up to date by patches from the simulation. */

import { LowWalls, layersCm } from "./low-wall.ts";
import { Surface } from "./surface.ts";

export { Surface };

/** These three match `crates/sim/src/snapshot.rs` and `terrain.rs`. */
const TERRAIN_VERSION = 2;
const HEADER_WORDS = 4;
export const CHUNK = 32;
const CELLS = CHUNK * CHUNK;
const CHUNK_WORDS = 1 + CELLS + CELLS / 4;

/** The same as `WRECK_CM` in `crates/sim/src/terrain.rs`. */
const WRECK_CM = 130;

/** A rectangle of cells. The end is not included. */
export interface Area {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** Steps between neighbouring cells at least this high are drawn as walls. */
const EARTH_STEP_CM = 120;
/** Trenches and buildings keep crisp edges at much lower steps. */
const BUILT_STEP_CM = 60;

/** What is left of a wall is in the way if it is higher than this. */
const RUBBLE_CM = 105;

export class TerrainField {
  /** Cells along a side, which is also metres. */
  size = 0;
  /** Centimetres. Without the sandbags of low walls, which lie on top of it. */
  height = new Int16Array(0);
  original = new Int16Array(0);
  surface = new Uint8Array(0);
  readonly #bare: boolean;
  readonly #walls = new LowWalls();

  /**
   * `bare` leaves out structures, wrecks and sandbags. That is what is drawn,
   * since they have models of their own.
   */
  constructor({ bare = false } = {}) {
    this.#bare = bare;
  }

  index(x: number, z: number): number {
    return z * this.size + x;
  }

  /** Copies a patch in. Returns the part of each chunk that really changed. */
  apply(patch: ArrayBuffer): Area[] {
    const words = new Int32Array(patch);
    const bytes = new Uint8Array(patch);
    const [version, size = 0, chunkSize, count = 0] = words;
    if (version !== TERRAIN_VERSION || chunkSize !== CHUNK) {
      throw new Error(`terrain version ${version}, chunk ${chunkSize}: rebuild the WASM`);
    }
    const fresh = size !== this.size;
    if (fresh) {
      this.size = size;
      this.height = new Int16Array(size * size);
      this.original = new Int16Array(size * size);
      this.surface = new Uint8Array(size * size);
    }
    const areas: Area[] = [];
    for (let n = 0; n < count; n++) {
      const start = HEADER_WORDS + n * CHUNK_WORDS;
      const { x0: left, z0: top } = chunkArea(words[start] ?? 0, size);
      const area = { x0: size, z0: size, x1: 0, z1: 0 };
      for (let i = 0; i < CELLS; i++) {
        const [x, z] = [left + (i % CHUNK), top + Math.floor(i / CHUNK)];
        const cell = z * size + x;
        const heights = words[start + 1 + i] ?? 0;
        const original = heights >> 16;
        const surface = bytes[(start + 1 + CELLS) * 4 + i] ?? 0;
        let height = ((heights << 16) >> 16) - layersCm(surface);
        if (this.#bare && surface === Surface.Structure) height = original;
        if (this.#bare && surface === Surface.Wreck) height -= WRECK_CM;
        if (
          !fresh &&
          this.height[cell] === height &&
          this.surface[cell] === surface &&
          this.original[cell] === original
        ) {
          continue;
        }
        this.height[cell] = height;
        this.original[cell] = original;
        this.surface[cell] = surface;
        area.x0 = Math.min(area.x0, x);
        area.z0 = Math.min(area.z0, z);
        area.x1 = Math.max(area.x1, x + 1);
        area.z1 = Math.max(area.z1, z + 1);
      }
      if (area.x1 > 0) areas.push(area);
    }
    if (!this.#bare) this.#walls.update(this, areas);
    return areas;
  }

  /** What the ground is at a point, if that is on the map. */
  surfaceAt(x: number, z: number): number | undefined {
    const [cx, cz] = [Math.floor(x), Math.floor(z)];
    const inside = cx >= 0 && cz >= 0 && cx < this.size && cz < this.size;
    return inside ? this.surface[this.index(cx, cz)] : undefined;
  }

  /** For tests that put a map together by hand. */
  findWalls(): void {
    this.#walls.update(this, [{ x0: 0, z0: 0, x1: this.size, z1: this.size }]);
  }

  /** Whether the step between two neighbouring cells is a wall, not a slope. */
  isStep(a: number, b: number): boolean {
    const step = Math.abs((this.height[a] ?? 0) - (this.height[b] ?? 0));
    if (step < BUILT_STEP_CM) return false;
    const [sa, sb] = [this.surface[a], this.surface[b]];
    if (sa === Surface.Masonry || sb === Surface.Masonry) return true;
    if (sa === Surface.Structure || sb === Surface.Structure) return true;
    if (sa === Surface.Wreck || sb === Surface.Wreck) return true;
    if (sa === Surface.Trench || sb === Surface.Trench) return true;
    // A cliff is a steep slope. As steps it would look like a staircase.
    if (sa === Surface.Rock || sb === Surface.Rock) return false;
    return step >= EARTH_STEP_CM;
  }

  /**
   * Splits the four cells around a corner into groups that share a surface.
   * Writes a group number per cell, or -1 outside the map. The cells are
   * north-west, north-east, south-west, south-east.
   */
  groupsAt(cx: number, cz: number, out: Int8Array): void {
    const { size } = this;
    const at = cz * size + cx;
    const [north, south, west, east] = [cz > 0, cz < size, cx > 0, cx < size];
    out[0] = north && west ? 0 : -1;
    out[1] = north && east ? 1 : -1;
    out[2] = south && west ? 2 : -1;
    out[3] = south && east ? 3 : -1;
    const joined = (p: number, q: number, a: number, b: number) =>
      out[p] !== -1 && out[q] !== -1 && !this.isStep(a, b);
    const top = joined(0, 1, at - size - 1, at - size);
    const left = joined(0, 2, at - size - 1, at - 1);
    const right = joined(1, 3, at - size, at);
    const bottom = joined(2, 3, at - 1, at);
    if (top) out[1] = 0;
    if (left) out[2] = 0;
    if (right) out[3] = out[1] ?? 0;
    if (bottom) {
      const [a, b] = [out[2] ?? 0, out[3] ?? 0];
      const low = Math.min(a, b);
      for (let k = 0; k < 4; k++) if (out[k] === a || out[k] === b) out[k] = low;
    }
  }

  /** Height in metres of the surface one cell belongs to, at one of its corners. */
  #cornerHeight(cx: number, cz: number, cell: number): number {
    const { height, size } = this;
    if (cx > 0 && cz > 0 && cx < size && cz < size) {
      const at = cz * size + cx;
      const [a, b] = [height[at - size - 1] ?? 0, height[at - size] ?? 0];
      const [c, d] = [height[at - 1] ?? 0, height[at] ?? 0];
      // Nearly everywhere the ground is so even that all four belong together. This is
      // asked for thousands of times in every frame.
      if (Math.max(a, b, c, d) - Math.min(a, b, c, d) < BUILT_STEP_CM) return (a + b + c + d) / 400;
    }
    this.groupsAt(cx, cz, groups);
    let [sum, count] = [0, 0];
    for (let k = 0; k < 4; k++) {
      if (groups[k] !== groups[cell]) continue;
      sum += this.height[(cz - 1 + (k >> 1)) * this.size + cx - 1 + (k & 1)] ?? 0;
      count++;
    }
    return sum / count / 100;
  }

  /** The middle of the nearest cell of finished trench, if one is that close. */
  trenchNear(x: number, z: number, reach: number): [x: number, z: number] | undefined {
    let best: [number, number] | undefined;
    let nearest = reach;
    for (let cz = Math.floor(z - reach); cz <= z + reach; cz++) {
      for (let cx = Math.floor(x - reach); cx <= x + reach; cx++) {
        if (cx < 0 || cz < 0 || cx >= this.size || cz >= this.size) continue;
        if (this.surface[this.index(cx, cz)] !== Surface.Trench) continue;
        const distance = Math.hypot(cx + 0.5 - x, cz + 0.5 - z);
        if (distance <= nearest) [nearest, best] = [distance, [cx + 0.5, cz + 0.5]];
      }
    }
    return best;
  }

  /** How far below its old height the ground is at a point, in metres. */
  dugAt(x: number, z: number): number {
    const [cx, cz] = [Math.floor(x), Math.floor(z)];
    if (cx < 0 || cz < 0 || cx >= this.size || cz >= this.size) return 0;
    const cell = this.index(cx, cz);
    return ((this.original[cell] ?? 0) - (this.height[cell] ?? 0)) / 100;
  }

  /** The height of a cell without the structure or wreck on it, in centimetres. */
  bareHeight(cell: number): number {
    const surface = this.surface[cell];
    if (surface === Surface.Structure) return this.original[cell] ?? 0;
    return (this.height[cell] ?? 0) - (surface === Surface.Wreck ? WRECK_CM : 0);
  }

  /** The height of the earth thrown up beside a trench, for a point in one. */
  aboveTrench(x: number, z: number): number | undefined {
    const [cx, cz] = [Math.floor(x), Math.floor(z)];
    if (cx < 0 || cz < 0 || cx >= this.size || cz >= this.size) return undefined;
    const own = this.index(cx, cz);
    if (this.surface[own] !== Surface.Trench) return undefined;
    let top = this.original[own] ?? 0;
    for (let z = Math.max(0, cz - 2); z <= Math.min(this.size - 1, cz + 2); z++) {
      for (let x = Math.max(0, cx - 2); x <= Math.min(this.size - 1, cx + 2); x++) {
        const cell = this.index(x, z);
        if (this.surface[cell] === Surface.Spoil) top = Math.max(top, this.height[cell] ?? 0);
      }
    }
    return top / 100;
  }

  /** Whether a point is on the floor of a finished trench. */
  isTrench(x: number, z: number): boolean {
    return this.surface[this.index(Math.floor(x), Math.floor(z))] === Surface.Trench;
  }

  /** Whether there is a wreck at a point. */
  isWreck(x: number, z: number): boolean {
    return this.surface[this.index(Math.floor(x), Math.floor(z))] === Surface.Wreck;
  }

  /** Whether a cell is dug out, all the way or in part. A crater is not. */
  #inTrench(cell: number): boolean {
    if (this.surface[cell] === Surface.Trench) return true;
    const below = (this.height[cell] ?? 0) < (this.original[cell] ?? 0);
    return below && this.surface[cell] === Surface.Spoil;
  }

  /**
   * The height that a vehicle stands at. It lies across the banks of a finished
   * trench and does not get down to the floor. Nor does it get onto walls, and
   * low ones are flat before it is there.
   */
  bridged(x: number, z: number): number {
    const [cx, cz] = [Math.floor(x), Math.floor(z)];
    const cell = this.index(cx, cz);
    const [surface, original] = [this.surface[cell], this.original[cell] ?? 0];
    const ruin = surface === Surface.Masonry && (this.height[cell] ?? 0) - original > RUBBLE_CM;
    if (ruin || surface === Surface.Structure) return original / 100;
    if (!this.#inTrench(cell)) {
      return this.#groundAt(x, z) - (surface === Surface.Wreck ? WRECK_CM / 100 : 0);
    }
    // In the middle of a wide trench the banks are two cells away.
    for (const reach of [1, 2]) {
      let [sum, count] = [0, 0];
      for (let bz = cz - reach; bz <= cz + reach; bz++) {
        for (let bx = cx - reach; bx <= cx + reach; bx++) {
          const bank = this.index(bx, bz);
          const on = this.surface[bank];
          if (this.#inTrench(bank) || on === Surface.Structure || on === Surface.Wreck) continue;
          sum += this.height[bank] ?? 0;
          count++;
        }
      }
      if (count > 0) return sum / count / 100;
    }
    return original / 100;
  }

  /** The height that a wreck itself lies at. */
  belowWreck(x: number, z: number): number {
    return this.heightAt(x, z) - (this.isWreck(x, z) ? WRECK_CM / 100 : 0);
  }

  /**
   * Height of the ground in metres, or of the sandbags there. Points off the map
   * use the nearest edge.
   */
  heightAt(x: number, z: number): number {
    return this.#groundAt(x, z) + (this.#bare ? 0 : this.#walls.topAt(x, z));
  }

  /** The low wall that somebody at a point can get behind, if there is one. */
  wallNear(x: number, z: number): { way: number; away: number; high: number } | undefined {
    const there = this.#walls.near(x, z);
    if (!there) return undefined;
    const way = Math.atan2(there.x - x, z - there.z);
    const high = this.heightAt(there.x, there.z) - this.heightAt(x, z);
    return { way, away: there.away, high };
  }

  #groundAt(x: number, z: number): number {
    if (this.size === 0) return 0;
    const cell = (v: number) => Math.min(this.size - 1, Math.max(0, Math.floor(v)));
    const [cx, cz] = [cell(x), cell(z)];
    const u = Math.min(1, Math.max(0, x - cx));
    const v = Math.min(1, Math.max(0, z - cz));
    const north = this.#cornerHeight(cx, cz, 3) * (1 - u) + this.#cornerHeight(cx + 1, cz, 2) * u;
    const south =
      this.#cornerHeight(cx, cz + 1, 1) * (1 - u) + this.#cornerHeight(cx + 1, cz + 1, 0) * u;
    return north * (1 - v) + south * v;
  }
}

const groups = new Int8Array(4);

export function chunkArea(chunk: number, size: number): Area {
  const perSide = size / CHUNK;
  const [x0, z0] = [(chunk % perSide) * CHUNK, Math.floor(chunk / perSide) * CHUNK];
  return { x0, z0, x1: x0 + CHUNK, z1: z0 + CHUNK };
}

/** Chunks with any cell within `reach` cells of the areas, in ascending order. */
export function chunksNear(areas: readonly Area[], reach: number, size: number): number[] {
  const perSide = size / CHUNK;
  const chunks = Array.from({ length: perSide * perSide }, (_, chunk) => chunk);
  return chunks.filter((chunk) => {
    const c = chunkArea(chunk, size);
    return areas.some(
      (a) =>
        a.x0 - reach < c.x1 && a.x1 + reach > c.x0 && a.z0 - reach < c.z1 && a.z1 + reach > c.z0,
    );
  });
}
