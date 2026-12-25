/**
 * Turns one chunk of the heightfield into triangles.
 *
 * Neighbouring cells of similar height share vertices and make a slope. Where
 * the step between them is steep, each keeps its own vertices and a wall joins
 * the two. The outline of the walls is smoothed so slanting trenches do not
 * look like staircases. Everything depends only on nearby cells, so two chunks
 * always agree about the border between them.
 */

import { CHUNK, chunkArea, Surface, type TerrainField } from "./field.ts";
import { hash, layeredNoise, noise } from "./noise.ts";

export interface GroundMesh {
  position: Float32Array<ArrayBuffer>;
  normal: Float32Array<ArrayBuffer>;
  /** Per vertex, 0 to 255: dug, scorched, depth below the original, rock. */
  soil: Uint8Array<ArrayBuffer>;
  /** Per vertex, 0 to 255: grass, masonry, unused, unused. */
  cover: Uint8Array<ArrayBuffer>;
  index: Uint16Array<ArrayBuffer>;
}

export interface TimberMesh {
  position: Float32Array<ArrayBuffer>;
  normal: Float32Array<ArrayBuffer>;
  colour: Uint8Array<ArrayBuffer>;
  index: Uint16Array<ArrayBuffer>;
}

export interface ChunkMesh {
  chunk: number;
  ground: GroundMesh;
  /** Vertices from here on belong to walls. */
  groundVertices: number;
  timber: TimberMesh;
  /** One 4x4 matrix each. */
  grass: Float32Array<ArrayBuffer>;
  stones: Float32Array<ArrayBuffer>;
}

const SMOOTHING_PASSES = 4;
/** Corners beyond the chunk that still influence it. */
const MARGIN = SMOOTHING_PASSES + 1;
/** A changed cell can alter any chunk within this many cells of it. */
export const MESH_REACH = MARGIN;

/** Corner numbers here count from `-MARGIN` to `CHUNK + MARGIN`. */
const SPAN = CHUNK + 2 * MARGIN + 1;
const JITTER_M = 0.12;
/** How far the foot of a wall stands out from its top. */
const LEAN_M = 0.2;
const CRAG_M = 3;

/** Chance of a stone in a cell, by surface. */
const STONES: Readonly<Record<number, number>> = {
  [Surface.Soil]: 0.05,
  [Surface.Grass]: 0.02,
  [Surface.Rock]: 0.07,
  [Surface.Spoil]: 0.16,
  [Surface.Scorched]: 0.12,
};

/** A plain array that grows, for output whose size is not known in advance. */
class List {
  #data = new Float32Array(4096);
  length = 0;

  push(...values: number[]): void {
    if (this.length + values.length > this.#data.length) {
      const larger = new Float32Array(this.#data.length * 2);
      larger.set(this.#data);
      this.#data = larger;
    }
    for (const value of values) this.#data[this.length++] = value;
  }

  at(i: number): number {
    return this.#data[i] ?? 0;
  }

  add(i: number, value: number): void {
    this.#data[i] = this.at(i) + value;
  }

  set(i: number, values: readonly number[]): void {
    this.#data.set(values, i);
  }

  floats(): Float32Array<ArrayBuffer> {
    return this.#data.slice(0, this.length);
  }

  /** Rounds 0..1 to 0..255. */
  bytes(): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(this.length);
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.min(1, Math.max(0, this.at(i))) * 255 + 0.5;
    }
    return bytes;
  }

  indices(): Uint16Array<ArrayBuffer> {
    const indices = new Uint16Array(this.length);
    indices.set(this.#data.subarray(0, this.length));
    return indices;
  }
}

type Point = readonly [x: number, y: number, z: number];

export function buildChunk(field: TerrainField, chunk: number): ChunkMesh {
  return new ChunkBuilder(field, chunk).build();
}

class ChunkBuilder {
  readonly #field: TerrainField;
  readonly #chunk: number;
  readonly #left: number;
  readonly #top: number;
  /** Sideways shift of each corner: x, z. */
  readonly #shift = new Float32Array(SPAN * SPAN * 2);
  /** Vertex used by each of the four cells around each corner. */
  readonly #vertexOf = new Int32Array(SPAN * SPAN * 4).fill(-1);
  readonly #position = new List();
  readonly #normal = new List();
  readonly #soil = new List();
  readonly #cover = new List();
  readonly #index = new List();
  readonly #timber = new TimberBuilder();

  constructor(field: TerrainField, chunk: number) {
    this.#field = field;
    this.#chunk = chunk;
    const area = chunkArea(chunk, field.size);
    [this.#left, this.#top] = [area.x0, area.z0];
  }

  build(): ChunkMesh {
    this.#smoothWallOutlines();
    this.#placeVertices();
    this.#fillCells();
    const groundVertices = this.#position.length / 3;
    this.#raiseWalls();
    this.#layBoards();
    return {
      chunk: this.#chunk,
      ground: {
        position: this.#position.floats(),
        normal: this.#normal.floats(),
        soil: this.#soil.bytes(),
        cover: this.#cover.bytes(),
        index: this.#index.indices(),
      },
      groundVertices,
      timber: this.#timber.finish(),
      ...this.#scatter(),
    };
  }

  #cell(x: number, z: number): number {
    return (this.#top + z) * this.#field.size + this.#left + x;
  }

  #onMap(x: number, z: number): boolean {
    const [wx, wz, { size }] = [this.#left + x, this.#top + z, this.#field];
    return wx >= 0 && wz >= 0 && wx < size && wz < size;
  }

  #corner(cx: number, cz: number): number {
    return (cz + MARGIN) * SPAN + cx + MARGIN;
  }

  #isWall(x: number, z: number, nx: number, nz: number): boolean {
    return (
      this.#onMap(x, z) &&
      this.#onMap(nx, nz) &&
      this.#field.isStep(this.#cell(x, z), this.#cell(nx, nz))
    );
  }

  /** Buildings and the map's edge stay on the grid. */
  #isPinned(cx: number, cz: number): boolean {
    for (let k = 0; k < 4; k++) {
      const [x, z] = [cx - 1 + (k & 1), cz - 1 + (k >> 1)];
      if (!this.#onMap(x, z)) return true;
      if (this.#field.surface[this.#cell(x, z)] === Surface.Masonry) return true;
    }
    return false;
  }

  /** Pulls each corner on a wall towards the middle of its neighbours. */
  #smoothWallOutlines(): void {
    const walls: { corner: number; neighbours: number[] }[] = [];
    for (let cz = -MARGIN; cz <= CHUNK + MARGIN; cz++) {
      for (let cx = -MARGIN; cx <= CHUNK + MARGIN; cx++) {
        const neighbours: number[] = [];
        if (this.#isWall(cx, cz - 1, cx, cz)) neighbours.push(1, 0);
        if (this.#isWall(cx - 1, cz - 1, cx - 1, cz)) neighbours.push(-1, 0);
        if (this.#isWall(cx - 1, cz, cx, cz)) neighbours.push(0, 1);
        if (this.#isWall(cx - 1, cz - 1, cx, cz - 1)) neighbours.push(0, -1);
        if (neighbours.length < 4 || this.#isPinned(cx, cz)) continue;
        walls.push({ corner: this.#corner(cx, cz), neighbours });
      }
    }
    if (walls.length === 0) return;
    let from = this.#shift;
    for (let pass = 0; pass < SMOOTHING_PASSES; pass++) {
      const to = from.slice();
      for (const { corner, neighbours } of walls) {
        let [sx, sz] = [0, 0];
        for (let i = 0; i < neighbours.length; i += 2) {
          const [dx = 0, dz = 0] = [neighbours[i], neighbours[i + 1]];
          const other = corner + dz * SPAN + dx;
          sx += dx + (from[other * 2] ?? 0);
          sz += dz + (from[other * 2 + 1] ?? 0);
        }
        const count = neighbours.length / 2;
        const ease = (own: number, mean: number) =>
          Math.min(0.35, Math.max(-0.35, (own + mean) / 2));
        to[corner * 2] = ease(from[corner * 2] ?? 0, sx / count);
        to[corner * 2 + 1] = ease(from[corner * 2 + 1] ?? 0, sz / count);
      }
      from = to;
    }
    this.#shift.set(from);
  }

  /** One vertex per group of cells around each corner, one cell past the chunk. */
  #placeVertices(): void {
    const { height, original, surface } = this.#field;
    const groups = new Int8Array(4);
    const heights = new Float64Array(4);
    for (let cz = -1; cz <= CHUNK + 1; cz++) {
      for (let cx = -1; cx <= CHUNK + 1; cx++) {
        const [wx, wz] = [this.#left + cx, this.#top + cz];
        if (wx < 0 || wz < 0 || wx > this.#field.size || wz > this.#field.size) continue;
        this.#field.groupsAt(wx, wz, groups);
        const corner = this.#corner(cx, cz);
        const pinned = this.#isPinned(cx, cz);
        const jitter = pinned ? 0 : JITTER_M;
        const x = wx + (this.#shift[corner * 2] ?? 0) + (hash(wx, wz) - 0.5) * jitter;
        const z = wz + (this.#shift[corner * 2 + 1] ?? 0) + (hash(wz + 99, wx) - 0.5) * jitter;

        let highest = Number.NEGATIVE_INFINITY;
        for (let g = 0; g < 4; g++) {
          let [sum, count] = [0, 0];
          for (let k = 0; k < 4; k++) {
            if (groups[k] !== g) continue;
            sum += height[this.#cell(cx - 1 + (k & 1), cz - 1 + (k >> 1))] ?? 0;
            count++;
          }
          heights[g] = sum / count / 100;
          if (count > 0) highest = Math.max(highest, sum / count / 100);
        }

        const rough = pinned ? 0 : (noise(wx * 0.9, wz * 0.9) - 0.5) * 0.12;
        for (let g = 0; g < 4; g++) {
          const own = heights[g] ?? 0;
          if (Number.isNaN(own)) continue;
          const vertex = this.#position.length / 3;
          let [count, mx, mz] = [0, 0, 0];
          let [dug, scorched, depth, rock, grass, masonry] = [0, 0, 0, 0, 0, 0];
          for (let k = 0; k < 4; k++) {
            if (groups[k] !== g) continue;
            this.#vertexOf[corner * 4 + k] = vertex;
            const cell = this.#cell(cx - 1 + (k & 1), cz - 1 + (k >> 1));
            const kind = surface[cell];
            if (kind === Surface.Spoil || kind === Surface.Trench) dug++;
            else if (kind === Surface.Scorched) scorched++;
            else if (kind === Surface.Rock) rock++;
            else if (kind === Surface.Grass) grass++;
            else if (kind === Surface.Masonry) masonry++;
            const sunk = ((original[cell] ?? 0) - (height[cell] ?? 0)) / 170;
            depth += Math.min(1, Math.max(0, sunk));
            mx += (k & 1) - 0.5;
            mz += (k >> 1) - 0.5;
            count++;
          }
          const lean = !pinned && own < highest - 0.6 ? LEAN_M / count : 0;
          // Nothing walks on rock, so it can be rougher than its true height.
          const crag = (rock / count) * (layeredNoise(wx * 0.31, wz * 0.31, 3) - 0.45) * CRAG_M;
          this.#position.push(x + mx * lean, own + rough + crag, z + mz * lean);
          this.#normal.push(0, 0, 0);
          this.#soil.push(dug / count, scorched / count, depth / count, rock / count);
          this.#cover.push(grass / count, masonry / count, 0, 0);
        }
      }
    }
  }

  /** The vertex a cell uses at one of its corners, given as 0 or 1 each way. */
  #vertex(x: number, z: number, right: number, down: number): number {
    return this.#vertexOf[this.#corner(x + right, z + down) * 4 + 3 - right - 2 * down] ?? -1;
  }

  #point(vertex: number): Point {
    const at = vertex * 3;
    return [this.#position.at(at), this.#position.at(at + 1), this.#position.at(at + 2)];
  }

  /** Two triangles per cell. Cells just outside count towards normals only. */
  #fillCells(): void {
    for (let z = -1; z <= CHUNK; z++) {
      for (let x = -1; x <= CHUNK; x++) {
        if (!this.#onMap(x, z)) continue;
        const inside = x >= 0 && z >= 0 && x < CHUNK && z < CHUNK;
        const [a, b] = [this.#vertex(x, z, 0, 0), this.#vertex(x, z, 1, 0)];
        const [c, d] = [this.#vertex(x, z, 0, 1), this.#vertex(x, z, 1, 1)];
        if (this.#cutAcross(a, b, c, d)) {
          this.#triangle(a, c, b, inside);
          this.#triangle(b, c, d, inside);
        } else {
          this.#triangle(a, c, d, inside);
          this.#triangle(a, d, b, inside);
        }
      }
    }
    for (let i = 0; i < this.#normal.length; i += 3) {
      const [x, y, z] = [this.#normal.at(i), this.#normal.at(i + 1), this.#normal.at(i + 2)];
      const length = Math.hypot(x, y, z);
      this.#normal.set(i, length > 0 ? [x / length, y / length, z / length] : [0, 1, 0]);
    }
  }

  #triangle(p: number, q: number, r: number, visible: boolean): void {
    const [x, y, z] = cross(this.#point(p), this.#point(q), this.#point(r));
    for (let k = 0; k < 3; k++) {
      const at = (k === 0 ? p : k === 1 ? q : r) * 3;
      this.#normal.add(at, x);
      this.#normal.add(at + 1, y);
      this.#normal.add(at + 2, z);
    }
    if (visible) this.#index.push(p, q, r);
  }

  /**
   * Whether to cut a cell from its north-east to its south-west corner.
   * Smoothing can pull a corner past the cell's middle, and then only one of
   * the two cuts does not fold over. Otherwise the flatter one is better: the
   * other gives slopes a sawtooth.
   */
  #cutAcross(a: number, b: number, c: number, d: number): boolean {
    const across = Math.min(this.#areaFromAbove(a, c, b), this.#areaFromAbove(b, c, d));
    const along = Math.min(this.#areaFromAbove(a, c, d), this.#areaFromAbove(a, d, b));
    if (Math.min(across, along) < 0.1) return across > along;
    const y = (vertex: number) => this.#position.at(vertex * 3 + 1);
    return Math.abs(y(b) - y(c)) < Math.abs(y(a) - y(d));
  }

  /** Twice the area. Negative if the triangle faces down. */
  #areaFromAbove(p: number, q: number, r: number): number {
    const at = this.#position;
    const [x, z] = [at.at(p * 3), at.at(p * 3 + 2)];
    return (
      (at.at(q * 3 + 2) - z) * (at.at(r * 3) - x) - (at.at(q * 3) - x) * (at.at(r * 3 + 2) - z)
    );
  }

  #raiseWalls(): void {
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        if (this.#isWall(x, z, x + 1, z)) {
          this.#wall(
            [x, z, this.#vertex(x, z, 1, 0), this.#vertex(x, z, 1, 1)],
            [x + 1, z, this.#vertex(x + 1, z, 0, 0), this.#vertex(x + 1, z, 0, 1)],
          );
        }
        if (this.#isWall(x, z, x, z + 1)) {
          this.#wall(
            [x, z, this.#vertex(x, z, 1, 1), this.#vertex(x, z, 0, 1)],
            [x, z + 1, this.#vertex(x, z + 1, 1, 0), this.#vertex(x, z + 1, 0, 0)],
          );
        }
        this.#fillGap(x, z);
      }
    }
    for (let i = 0; i < CHUNK; i++) {
      this.#fillGapAtMapEdge(CHUNK, i);
      this.#fillGapAtMapEdge(i, CHUNK);
    }
  }

  /** Joins two cells. Each side is its cell and its vertices along the border. */
  #wall(
    [ax, az, a0, a1]: readonly [number, number, number, number],
    [bx, bz, b0, b1]: readonly [number, number, number, number],
  ): void {
    const { height, surface } = this.#field;
    const [cellA, cellB] = [this.#cell(ax, az), this.#cell(bx, bz)];
    const aIsHigher = (height[cellA] ?? 0) > (height[cellB] ?? 0);
    this.#quad([a0, a1, b0, b1], aIsHigher);
    const [low, high] = aIsHigher ? [cellB, cellA] : [cellA, cellB];
    if (surface[low] !== Surface.Trench || surface[high] === Surface.Masonry) return;
    const [top, foot] = aIsHigher
      ? [[a0, a1] as const, [b0, b1] as const]
      : [
          [b0, b1],
          [a0, a1],
        ];
    const line = [top[0], top[1], foot[0], foot[1]].map((v) => this.#point(v ?? 0));
    this.#timber.line(line as [Point, Point, Point, Point], [
      aIsHigher ? bx - ax : ax - bx,
      aIsHigher ? bz - az : az - bz,
    ]);
  }

  /** Four vertices of its own, so the wall is lit as a flat face. */
  #quad([a0, a1, b0, b1]: [number, number, number, number], aIsHigher: boolean): void {
    if (a0 === b0 && a1 === b1) return;
    const first = this.#position.length / 3;
    const one = cross(this.#point(a0), this.#point(a1), this.#point(b0));
    const two = cross(this.#point(a1), this.#point(b1), this.#point(b0));
    const sum = [one[0] + two[0], one[1] + two[1], one[2] + two[2]] as const;
    const length = Math.hypot(...sum);
    const top = aIsHigher ? a0 : b0;
    for (const [vertex, isTop] of [
      [a0, aIsHigher],
      [a1, aIsHigher],
      [b0, !aIsHigher],
      [b1, !aIsHigher],
    ] as const) {
      this.#position.push(...this.#point(vertex));
      if (length === 0) this.#normal.push(0, 1, 0);
      else this.#normal.push(sum[0] / length, sum[1] / length, sum[2] / length);
      const masonry = this.#cover.at(top * 4 + 1);
      const rock = this.#soil.at(top * 4 + 3);
      const scorched = this.#soil.at(top * 4 + 1);
      const shade = isTop ? 0.1 : masonry > 0 ? 0.35 : 0.95;
      this.#soil.push(1 - rock, scorched * 0.6, shade, rock);
      this.#cover.push(0, masonry, 0, 0);
    }
    if (a0 !== b0) this.#index.push(first, first + 1, first + 2);
    if (a1 !== b1) this.#index.push(first + 1, first + 3, first + 2);
  }

  /**
   * Where three or four heights meet, leaning walls leave a sliver open
   * between them. Both sides are filled, since either can face the camera.
   */
  #fillGap(cx: number, cz: number): void {
    const corner = this.#corner(cx, cz) * 4;
    const around = [0, 1, 3, 2].map((k) => this.#vertexOf[corner + k] ?? -1);
    const ring = around.filter((v, i) => v !== -1 && v !== around[(i + 3) % 4]);
    if (ring.length < 3) return;
    const [a = 0, b = 0, c = 0, d] = ring;
    for (const [p, q, r] of d === undefined
      ? [[a, b, c] as const]
      : [[a, b, c] as const, [a, c, d] as const]) {
      const first = this.#position.length / 3;
      for (const vertex of [p, q, r]) {
        this.#position.push(...this.#point(vertex));
        this.#normal.push(0, 1, 0);
        this.#soil.push(1, 0, 0.6, 0);
        this.#cover.push(0, this.#cover.at(vertex * 4 + 1), 0, 0);
      }
      this.#index.push(first, first + 1, first + 2, first, first + 2, first + 1);
    }
  }

  /** Corners on the far edges of the map belong to no other chunk. */
  #fillGapAtMapEdge(cx: number, cz: number): void {
    if (this.#onMap(cx, cz)) return;
    this.#fillGap(cx, cz);
  }

  /** Slats along the middle of finished trenches. */
  #layBoards(): void {
    for (let cz = 0; cz < CHUNK; cz++) {
      for (let cx = 0; cx < CHUNK; cx++) {
        if (!this.#isTrench(cx, cz) || !this.#isTrench(cx - 1, cz)) continue;
        if (!this.#isTrench(cx, cz - 1) || !this.#isTrench(cx - 1, cz - 1)) continue;
        // The way the trench runs is the way its cells are spread out.
        let [xx, zz, xz] = [0, 0, 0];
        for (let dz = -3; dz < 3; dz++) {
          for (let dx = -3; dx < 3; dx++) {
            if (!this.#isTrench(cx + dx, cz + dz)) continue;
            const [ox, oz] = [dx + 0.5, dz + 0.5];
            xx += ox * ox;
            zz += oz * oz;
            xz += ox * oz;
          }
        }
        const heading = Math.atan2(2 * xz, xx - zz) / 2;
        const [x, y, z] = this.#point(this.#vertexOf[this.#corner(cx, cz) * 4 + 3] ?? 0);
        const seed = this.#left + cx + (this.#top + cz) * 7;
        this.#timber.slat([x, y, z], heading, -0.25, seed);
        this.#timber.slat([x, y, z], heading, 0.25, seed + 1);
      }
    }
  }

  #isTrench(x: number, z: number): boolean {
    return this.#onMap(x, z) && this.#field.surface[this.#cell(x, z)] === Surface.Trench;
  }

  /** Grass tufts and stones. A cell keeps its own until its surface changes. */
  #scatter(): { grass: Float32Array<ArrayBuffer>; stones: Float32Array<ArrayBuffer> } {
    const [grass, stones] = [new List(), new List()];
    for (let z = 0; z < CHUNK; z++) {
      for (let x = 0; x < CHUNK; x++) {
        const [wx, wz] = [this.#left + x, this.#top + z];
        const kind = this.#field.surface[this.#cell(x, z)];
        const put = (list: List, n: number, size: number, squash: number) => {
          const [px, pz] = [wx + hash(wx * 3 + n, wz), wz + hash(wx, wz * 3 + n)];
          const turn = hash(wx + n * 7, wz - n) * Math.PI * 2;
          const [sin, cos] = [Math.sin(turn) * size, Math.cos(turn) * size];
          const y = this.#field.heightAt(px, pz);
          list.push(cos, 0, -sin, 0, 0, size * squash, 0, 0, sin, 0, cos, 0, px, y, pz, 1);
        };
        const luck = hash(wx + 1000, wz);
        if (kind === Surface.Grass) {
          for (let n = 0; n < Math.floor(luck * 3.2); n++) {
            put(grass, n, 0.7 + hash(wz, wx + n) * 1.1, 1);
          }
        }
        const chance =
          kind !== Surface.Masonry && this.#nearRuin(x, z) ? 0.65 : (STONES[kind ?? 0] ?? 0);
        if (luck < chance) {
          const size = 0.2 + hash(wz + 5, wx) ** 3 * (kind === Surface.Rock ? 2 : 1);
          put(stones, 9, size, 0.6 + hash(wx, wz + 5) * 0.7);
        }
      }
    }
    return { grass: grass.floats(), stones: stones.floats() };
  }

  #nearRuin(x: number, z: number): boolean {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!this.#onMap(x + dx, z + dz)) continue;
        if (this.#field.surface[this.#cell(x + dx, z + dz)] === Surface.Masonry) return true;
      }
    }
    return false;
  }
}

/** Planks, posts and floor slats, all plain boxes. */
class TimberBuilder {
  readonly #position = new List();
  readonly #normal = new List();
  readonly #colour = new List();
  readonly #index = new List();

  /** Lines one stretch of wall. `facing` points into the trench. */
  line([t0, t1, f0, f1]: [Point, Point, Point, Point], facing: readonly [number, number]): void {
    const [top, foot] = [(t0[1] + t1[1]) / 2, (f0[1] + f1[1]) / 2];
    const [dx, dz] = [f1[0] - f0[0], f1[2] - f0[2]];
    const length = Math.hypot(dx, dz);
    if (top - foot < 1 || length < 0.15) return;
    const along = Math.atan2(dz, dx);
    // Square to the wall, on the side that faces into the trench.
    const side = Math.sign(-dz * facing[0] + dx * facing[1]) || 1;
    const [nx, nz] = [(-dz / length) * side, (dx / length) * side];
    const seed = Math.round(f0[0] * 8 + f0[2] * 131);
    const at = (t: number, out: number): Point => [
      (f0[0] + f1[0]) * 0.5 * (1 - t) + (t0[0] + t1[0]) * 0.5 * t + nx * out,
      foot + (top - foot) * t,
      (f0[2] + f1[2]) * 0.5 * (1 - t) + (t0[2] + t1[2]) * 0.5 * t + nz * out,
    ];
    for (let k = 0; k < 3; k++) {
      const size = [length * 1.03, (top - foot) / 3.7, 0.08] as const;
      this.#box(at((k + 0.5) / 3.2, 0.07), size, along, 0.75 + hash(seed, k) * 0.7);
    }
    if (seed % 2 === 0) {
      const size = [0.13, (top - foot) * 1.05, 0.13] as const;
      this.#box(at(0.48, 0.15), size, along, 0.6 + hash(seed, 9) * 0.4);
    }
  }

  slat([x, y, z]: Point, heading: number, offset: number, seed: number): void {
    const at: Point = [x + Math.cos(heading) * offset, y + 0.07, z + Math.sin(heading) * offset];
    const turn = heading + Math.PI / 2 + (hash(seed, 3) - 0.5) * 0.12;
    this.#box(at, [0.95, 0.06, 0.3], turn, 1 + hash(seed, 4) * 0.7);
  }

  /** `size` is along, up and across. `turn` is where along points on the map. */
  #box([x, y, z]: Point, size: readonly number[], turn: number, shade: number): void {
    const [hx = 0, hy = 0, hz = 0] = size.map((s) => s / 2);
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    // The underside is never seen.
    const faces = [
      [0, 1, 0],
      [1, 0, 0],
      [-1, 0, 0],
      [0, 0, 1],
      [0, 0, -1],
    ] as const;
    for (const [nx, ny, nz] of faces) {
      const first = this.#position.length / 3;
      for (const [u, v] of [
        [-1, -1],
        [-1, 1],
        [1, 1],
        [1, -1],
      ] as const) {
        const px = (nx + (nx === 0 ? u : 0)) * hx;
        const py = (ny + (ny === 0 ? v : 0)) * hy;
        const pz = (nz + (ny !== 0 ? v : nx !== 0 ? u : 0)) * hz;
        this.#position.push(x + px * cos - pz * sin, y + py, z + px * sin + pz * cos);
        this.#normal.push(nx * cos - nz * sin, ny, nx * sin + nz * cos);
        this.#colour.push(0.21 * shade, 0.155 * shade, 0.105 * shade, 1);
      }
      const flip = nx > 0 || nz < 0;
      const order = flip ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      this.#index.push(...(ny > 0 ? [0, 1, 2, 0, 2, 3] : order).map((i) => first + i));
    }
  }

  finish(): TimberMesh {
    return {
      position: this.#position.floats(),
      normal: this.#normal.floats(),
      colour: this.#colour.bytes(),
      index: this.#index.indices(),
    };
  }
}

/** Points out of the triangle's front, twice as long as its area. */
function cross(a: Point, b: Point, c: Point): Point {
  const [ux, uy, uz] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const [vx, vy, vz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}
