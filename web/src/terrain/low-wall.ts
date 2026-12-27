/**
 * Where the sandbags of low walls lie. The simulation knows which cells a wall
 * goes through and how many layers are left in each. That is all there is to go
 * by, as a player may not know more than that. Here a line is put through the
 * cells, so that slanting walls do not go in steps, and the bags along it.
 */

import type { Area, TerrainField } from "./field.ts";
import { List } from "./list.ts";
import { hash } from "./noise.ts";
import { Surface } from "./surface.ts";

/** How much of a wall is left, by surface. */
const LAYERS: Readonly<Record<number, number>> = {
  [Surface.LowWall1]: 1,
  [Surface.LowWall2]: 2,
  [Surface.LowWall3]: 3,
  [Surface.BrokenWall0]: 0,
  [Surface.BrokenWall1]: 1,
  [Surface.BrokenWall2]: 2,
};
export const isLowWall = (surface: number | undefined): boolean =>
  surface !== undefined && surface >= Surface.LowWall1 && surface <= Surface.BrokenWall2;
/** The same as in `crates/sim/src/terrain/low_wall.rs`. */
const LAYER_CM = 30;
export const layersCm = (surface: number): number => (LAYERS[surface] ?? 0) * LAYER_CM;

/** How high the bags of so many layers lie. */
const TOPS_M = [0, 0.3, 0.6, 0.86] as const;
/** They are that high so far from the middle, and end at the second. */
const [FLAT_M, HALF_M] = [0.3, 0.47];

/** Cells of a wall, one way and the other, that say where its middle is. */
const REACH = 3;
/** And how far that is from the middle of the cell at most, in metres. */
const MOST_OFF_M = 0.4;
/** A changed cell can alter the bags within this many cells of it. */
export const WALL_REACH = REACH + 1;

/** From the middle of a bed to where the next one begins. */
interface Arm {
  /** The way there, which is one metre long. */
  x: number;
  z: number;
  reach: number;
  /** The cell of the next one. The wall ends there if there is none. */
  to: number | undefined;
}

/** One cell of a wall. */
export interface Bed {
  cell: number;
  x: number;
  z: number;
  layers: number;
  broken: boolean;
  arms: Arm[];
}

const SIDES = [
  [0, -1],
  [-1, 0],
  [1, 0],
  [0, 1],
] as const;

type Field = Pick<TerrainField, "size" | "surface">;

/** All that is left of walls in some part of the map. */
export function bedsIn(field: Field, area: Area): Bed[] {
  const { size, surface } = field;
  const isWall = (x: number, z: number) =>
    x >= 0 && z >= 0 && x < size && z < size && isLowWall(surface[z * size + x]);
  const next = (cell: number): number[] => {
    const [x, z] = [cell % size, Math.floor(cell / size)];
    return SIDES.filter(([dx, dz]) => isWall(x + dx, z + dz)).map(
      ([dx, dz]) => cell + dz * size + dx,
    );
  };
  const middles = new Map<number, readonly [number, number]>();
  const middle = (cell: number) => {
    const known = middles.get(cell) ?? middleOf(cell, size, next);
    middles.set(cell, known);
    return known;
  };

  const beds: Bed[] = [];
  const [x1, z1] = [Math.min(size, area.x1), Math.min(size, area.z1)];
  for (let cz = Math.max(0, area.z0); cz < z1; cz++) {
    for (let cx = Math.max(0, area.x0); cx < x1; cx++) {
      if (!isWall(cx, cz)) continue;
      const cell = cz * size + cx;
      const [x, z] = middle(cell);
      const arms = next(cell).map((to): Arm => {
        const [tx, tz] = middle(to);
        const length = Math.hypot(tx - x, tz - z) || 1;
        return { x: (tx - x) / length, z: (tz - z) / length, reach: length / 2, to };
      });
      const [only, other] = arms;
      if (only && !other) arms.push({ x: -only.x, z: -only.z, reach: only.reach, to: undefined });
      const kind = surface[cell] ?? 0;
      const broken = kind >= Surface.BrokenWall0;
      beds.push({ cell, x, z, layers: LAYERS[kind] ?? 0, broken, arms });
    }
  }
  return beds;
}

/**
 * Where a wall goes through a cell. A straight line is laid through the cells
 * before and after it, of which the nearest count most.
 */
function middleOf(
  start: number,
  size: number,
  next: (cell: number) => number[],
): readonly [x: number, z: number] {
  const [ownX, ownZ] = [(start % size) + 0.5, Math.floor(start / size) + 0.5];
  const ways = next(start);
  if (ways.length === 0 || ways.length > 2) return [ownX, ownZ];
  let [all, first, second, sumX, sumZ, firstX, firstZ] = [REACH + 1, 0, 0, 0, 0, 0, 0];
  ways.forEach((way, side) => {
    let [before, cell] = [start, way];
    for (let far = 1; far <= REACH; far++) {
      const weight = REACH + 1 - far;
      const at = side === 0 ? far : -far;
      const [x, z] = [(cell % size) + 0.5 - ownX, Math.floor(cell / size) + 0.5 - ownZ];
      all += weight;
      first += weight * at;
      second += weight * at * at;
      sumX += weight * x;
      sumZ += weight * z;
      firstX += weight * at * x;
      firstZ += weight * at * z;
      const further = next(cell);
      // It ends there, or others join it.
      if (further.length !== 2) return;
      [before, cell] = [cell, (further[0] === before ? further[1] : further[0]) ?? cell];
    }
  });
  const spread = all * second - first * first;
  const off = (sum: number, tilted: number) =>
    Math.min(MOST_OFF_M, Math.max(-MOST_OFF_M, (sum * second - tilted * first) / spread));
  return [ownX + off(sumX, firstX), ownZ + off(sumZ, firstZ)];
}

/** Knows how high the bags are anywhere, for those who climb over them. */
export class LowWalls {
  readonly #beds = new Map<number, Bed>();
  /**
   * How many cells it is to the next ones, if there may be some that close: 1 for
   * this cell and those around it, or 2. Nearly everywhere there are none.
   */
  #near = new Uint8Array(0);
  #size = 0;

  /** Finds out what has become of them where the ground has changed. */
  update(field: Field, areas: readonly Area[]): void {
    const { size } = field;
    if (this.#near.length !== size * size) {
      this.#near = new Uint8Array(size * size);
      this.#beds.clear();
    }
    this.#size = size;
    for (const area of areas) {
      if (!this.#concerns(field, area)) continue;
      const part = grown(area, WALL_REACH, size);
      eachCell(part, size, (cell) => this.#beds.delete(cell));
      for (const bed of bedsIn(field, part)) this.#beds.set(bed.cell, bed);
      eachCell(grown(part, 2, size), size, (cell) => {
        const isNear = (reach: number) => !this.#around(cell, reach).next().done;
        this.#near[cell] = isNear(1) ? 1 : isNear(2) ? 2 : 0;
      });
    }
  }

  #concerns({ size, surface }: Field, area: Area): boolean {
    let found = false;
    eachCell(area, size, (cell) => {
      found ||= isLowWall(surface[cell]) || this.#beds.has(cell);
    });
    return found;
  }

  *#around(cell: number, reach: number): Generator<Bed> {
    const [x, z] = [cell % this.#size, Math.floor(cell / this.#size)];
    for (let dz = -reach; dz <= reach; dz++) {
      for (let dx = -reach; dx <= reach; dx++) {
        if (x + dx < 0 || x + dx >= this.#size) continue;
        const bed = this.#beds.get((z + dz) * this.#size + x + dx);
        if (bed) yield bed;
      }
    }
  }

  /** How high they are above the ground at a point, in metres. */
  topAt(x: number, z: number): number {
    const cell = Math.floor(z) * this.#size + Math.floor(x);
    if (this.#near[cell] !== 1) return 0;
    let top = 0;
    for (const bed of this.#around(cell, 1)) {
      const high = TOPS_M[bed.layers] ?? 0;
      if (high <= top) continue;
      const off = nearest(bed, x, z).away;
      top = Math.max(top, high * Math.min(1, Math.max(0, (HALF_M - off) / (HALF_M - FLAT_M))));
    }
    return top;
  }

  /** The nearest place in the middle of a wall that is worth hiding behind. */
  near(x: number, z: number): Near | undefined {
    const cell = Math.floor(z) * this.#size + Math.floor(x);
    if (!this.#near[cell]) return undefined;
    let best: Near | undefined;
    for (const bed of this.#around(cell, 2)) {
      if (bed.layers < HIDES) continue;
      const there = nearest(bed, x, z);
      if (there.away < (best?.away ?? COVERS_M)) best = there;
    }
    return best;
  }
}

/** Somewhere in the middle of a wall. */
interface Near {
  x: number;
  z: number;
  away: number;
}
/** So many layers are worth hiding behind, for those who are no further away than this. */
const [HIDES, COVERS_M] = [2, 2.4];

/** The place in the middle of the wall in one cell that is closest to a point. */
function nearest(bed: Bed, x: number, z: number): Near {
  const [dx, dz] = [x - bed.x, z - bed.z];
  let best: Near = { x: bed.x, z: bed.z, away: Math.hypot(dx, dz) };
  for (const arm of bed.arms) {
    const t = Math.min(arm.reach, Math.max(0, dx * arm.x + dz * arm.z));
    const away = Math.hypot(dx - arm.x * t, dz - arm.z * t);
    if (away < best.away) best = { x: bed.x + arm.x * t, z: bed.z + arm.z * t, away };
  }
  return best;
}

const grown = ({ x0, z0, x1, z1 }: Area, by: number, size: number): Area => ({
  x0: Math.max(0, x0 - by),
  z0: Math.max(0, z0 - by),
  x1: Math.min(size, x1 + by),
  z1: Math.min(size, z1 + by),
});

function eachCell({ x0, z0, x1, z1 }: Area, size: number, visit: (cell: number) => void): void {
  for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) visit(z * size + x);
}

/** Copies of one sack, which is a metre long, high and deep. */
export interface SackMesh {
  /** One 4x4 matrix each. */
  place: Float32Array<ArrayBuffer>;
  /** How bright each is: red, green and blue. */
  tone: Float32Array<ArrayBuffer>;
}

/** Of a sack in a wall, in metres. */
const [LONG_M, HIGH_M, DEEP_M] = [0.57, 0.24, 0.36];
/** Courses lie so far above each other, and the first one so far above the ground. */
const [COURSE_M, FIRST_M] = [0.215, 0.09];
/** The top course lies across, which ties both sides together. */
const TOP = 3;
/** Cells shorter than this along the wall have three sacks for every two of them. */
const SHORT_M = 0.875;
/** Courses that lie there after each layer. After the first, half of the second is missing. */
const COURSES = [0, 2, 3, 4] as const;
/** The lower, the less of the sky a sack sees. */
const SHADE = [0.72, 0.86, 0.95, 1.04] as const;

/** Part of a wall where sacks lie: how far along an arm, or in the middle if there is none. */
interface Slot {
  arm: Arm | undefined;
  at: number;
}
const HERE: Slot = { arm: undefined, at: 0 };

/** Lays the sacks of all walls in a part of the map. */
export function laySacks(
  field: Pick<TerrainField, "size" | "surface" | "heightAt">,
  area: Area,
): SackMesh {
  const [place, tone] = [new List(), new List()];
  const pile = new Pile(field, place, tone);
  for (const bed of bedsIn(field, area)) pile.lay(bed);
  return { place: place.floats(), tone: tone.floats() };
}

class Pile {
  readonly #field: Pick<TerrainField, "size" | "surface" | "heightAt">;
  readonly #place: List;
  readonly #tone: List;
  #seed = 0;

  constructor(field: Pick<TerrainField, "size" | "surface" | "heightAt">, place: List, tone: List) {
    [this.#field, this.#place, this.#tone] = [field, place, tone];
  }

  lay(bed: Bed): void {
    this.#seed = bed.cell * 64;
    if (bed.arms.length === 0) this.#heap(bed);
    else {
      const courses = COURSES[bed.layers] ?? 0;
      for (let row = 0; row < courses; row++) {
        for (const slot of slotsOf(bed, row, this.#field.size)) {
          if (bed.layers > 1 || row === 0 || !slot.arm) this.#course(bed, slot, row);
        }
      }
    }
    if (bed.broken) this.#scatter(bed);
  }

  /** From 0 to 1, another one each time. */
  #luck(): number {
    this.#seed++;
    return hash(this.#seed, 77);
  }

  #around(most: number): number {
    return most * (2 * this.#luck() - 1);
  }

  /** The sacks on both sides of the middle, or the one that lies across. */
  #course(bed: Bed, { arm, at }: Slot, row: number): void {
    const [a, b] = bed.arms;
    // In the middle of a bend it lies between both ways.
    const way = arm ?? { x: (a?.x ?? 1) - (b?.x ?? 0), z: (a?.z ?? 0) - (b?.z ?? 0) };
    const length = Math.hypot(way.x, way.z) || 1;
    const [dx, dz] = [way.x / length, way.z / length];
    const far = (arm?.reach ?? 0) * at;
    const [x, z] = [bed.x + (arm?.x ?? 0) * far, bed.z + (arm?.z ?? 0) * far];
    const y = FIRST_M + row * COURSE_M;
    const last = bed.broken ? (COURSES[bed.layers] ?? 0) - 1 - row : 9;
    // What a shell has taken away, mostly from the top.
    const missing = last === 0 ? 0.55 : last === 1 ? 0.15 : 0;
    if (row === TOP) {
      const turn = Math.PI / 2 + this.#around(0.2);
      this.#sack(x, z, y, dx, dz, turn, SHADE[TOP], { long: 0.62, deep: 0.37 });
      return;
    }
    const out = 0.27 - 0.045 * row;
    for (const side of [-out, out]) {
      if (this.#luck() < missing) continue;
      const along = this.#around(0.03);
      const [px, pz] = [x - dz * side + dx * along, z + dx * side + dz * along];
      this.#sack(px, pz, y, dx, dz, this.#around(0.13), SHADE[row] ?? 1);
    }
  }

  /** Nobody knows which way a wall goes that has only one cell so far. */
  #heap({ x, z, layers }: Bed): void {
    for (let row = 0; row < (COURSES[layers] ?? 0); row++) {
      const [dx, dz] = row % 2 ? [0, 1] : [1, 0];
      for (const side of [-0.18, 0.18]) {
        const y = FIRST_M + row * COURSE_M;
        const turn = this.#around(0.15);
        this.#sack(x - dz * side, z + dx * side, y, dx, dz, turn, SHADE[row] ?? 1);
      }
    }
  }

  /** What has been knocked off lies beside it, torn and half empty. */
  #scatter({ x, z, layers, arms }: Bed): void {
    const [dx, dz] = [arms[0]?.x ?? 1, arms[0]?.z ?? 0];
    const count = layers === 0 ? 6 : 3 - layers;
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const aside = layers === 0 ? this.#around(0.7) : side * (0.68 + 0.25 * this.#luck());
      const along = this.#around(0.45);
      const lies = layers === 0 ? 0.05 + 0.055 * (i % 2) : 0.07;
      const [px, pz] = [x + dx * along - dz * aside, z + dz * along + dx * aside];
      this.#sack(px, pz, lies, dx, dz, this.#around(1.6), 0.72 + 0.12 * this.#luck(), {
        long: 0.62,
        high: 0.17,
      });
    }
  }

  /** `up` is above the ground, and the turn is from the way that the wall goes. */
  #sack(
    x: number,
    z: number,
    up: number,
    dx: number,
    dz: number,
    turn: number,
    shade: number,
    { long = LONG_M, high = HIGH_M, deep = DEEP_M } = {},
  ): void {
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
    const [ax, az] = [dx * cos - dz * sin, dz * cos + dx * sin];
    const h = (t: number) => this.#field.heightAt(x + dx * t, z + dz * t);
    // Along the wall it goes up and down with the ground.
    const climb = h(0.25) - h(-0.25);
    const rise = (ax * dx + az * dz) * climb * 2;
    const [l, d, t] = [long, deep, high].map((size) => size * (1 + this.#around(0.07)));
    this.#place.push(ax * (l ?? 0), rise * (l ?? 0), az * (l ?? 0), 0);
    this.#place.push(this.#around(0.02), t ?? 0, this.#around(0.02), 0);
    this.#place.push(-az * (d ?? 0), 0, ax * (d ?? 0), 0);
    this.#place.push(x, h(0) + up, z, 1);
    const tone = shade * (0.76 + 0.42 * this.#luck());
    this.#tone.push(tone, tone, tone * (0.97 + 0.05 * this.#luck()));
  }
}

/** Where the sacks of one course lie in a cell, half a sack further in every other one. */
function slotsOf(bed: Bed, row: number, size: number): Slot[] {
  const { cell, arms } = bed;
  const on = (at: number) => arms.map((arm) => ({ arm, at }));
  // The upper courses end a little earlier.
  const inside = (slots: Slot[]) => slots.filter(({ arm }) => row === 0 || arm?.to !== undefined);
  const isShort = arms.reduce((sum, { reach }) => sum + reach, 0) < SHORT_M;
  if (row === TOP) return isShort ? on(0.5) : [HERE, ...inside(on(2 / 3))];
  // Of two cells side by side one is even and the other is not.
  const isEven = ((cell % size) + Math.floor(cell / size)) % 2 === 0;
  if (isShort) return (row === 1) === isEven ? [HERE] : on(2 / 3);
  if (row !== 1) return on(0.5);
  // A sack that lies in two cells belongs to one of them.
  return [HERE, ...on(1).filter(({ arm }) => arm.to !== undefined && arm.to > cell)];
}
