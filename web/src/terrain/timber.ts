/**
 * Everything made of wood in a trench: the lining of its walls, the slats on its
 * floor, and a ledge along both walls to shoot over the bank from, with things
 * to get up on it by.
 */

import { List } from "./list.ts";
import { hash } from "./noise.ts";

export type Point = readonly [x: number, y: number, z: number];
type Colour = readonly [r: number, g: number, b: number];

export interface TimberMesh {
  position: Float32Array<ArrayBuffer>;
  normal: Float32Array<ArrayBuffer>;
  colour: Uint8Array<ArrayBuffer>;
  index: Uint16Array<ArrayBuffer> | Uint32Array<ArrayBuffer>;
}

/** How high the ledge is, and how far it comes out from the foot of the wall. */
export const LEDGE_M = 1;
export const LEDGE_DEEP_M = 0.52;
/** For each stretch: both ends of its foot, and the way into the trench (x, z). */
export const LEDGE_NUMBERS = 8;

/** About a metre of ledge. The trench is to the right of the way from `a` to `b`. */
export interface Stretch {
  /** The foot of the wall. */
  a: Point;
  b: Point;
  normal: readonly [number, number];
  /** Where each end goes for every metre away from the wall. */
  outA: readonly [number, number];
  outB: readonly [number, number];
  /** Whether the ledge goes on there. */
  joinsA: boolean;
  joinsB: boolean;
}

const TIMBER: Colour = [0.21, 0.155, 0.105];
const EARTH: Colour = [0.112, 0.076, 0.048];
const CRATE: Colour = [0.17, 0.17, 0.1];
const PALE: Colour = [0.3, 0.225, 0.14];
const IRON: Colour = [0.05, 0.045, 0.04];
const BURLAP: Colour = [0.212, 0.168, 0.1];

const STEP_M = 0.5;
/** Along the wall, up and across. */
const BAG = [0.62, 0.23, 0.36] as const;
const BAG_SIDES = 8;

/** Mostly plain boxes. */
export class TimberBuilder {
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

  /** Earth behind planks, with a beam along its edge and a board to stand on. */
  ledge(s: Stretch, seed: number): void {
    const luck = (n: number) => hash(seed, n);
    const edge = LEDGE_M - 0.1;
    // In a tight corner there is no front.
    if (frontOf(s) > 0.05) {
      for (let k = 0; k < 3; k++) {
        const [low, high] = [(k * edge) / 3 + 0.01, ((k + 1) * edge) / 3 - 0.01];
        const out = LEDGE_DEEP_M - 0.02 - 0.025 * luck(k);
        // Nobody nailed them on quite level.
        const tilt = (luck(k + 3) - 0.5) * 0.03;
        this.#board(s, [out - 0.05, out], [low, high], 0.75 + 0.65 * luck(k + 6), tilt);
      }
      this.#board(s, [LEDGE_DEEP_M - 0.12, LEDGE_DEEP_M], [edge, LEDGE_M], 1.15 + 0.4 * luck(9));
    }
    const top = [0, 1].flatMap((t) => [
      place(s, t, 0, LEDGE_M - 0.045 + 0.03 * hash(Math.round((t ? s.b : s.a)[0] * 50), 1)),
      place(s, t, LEDGE_DEEP_M - 0.06, LEDGE_M - 0.03),
    ]) as [Point, Point, Point, Point];
    this.#quad([top[0], top[1], top[3], top[2]], EARTH, 0.8 + 0.4 * luck(10));
    // Here and there the board has gone.
    if (luck(11) > 0.12) {
      const out = 0.16 + 0.05 * luck(12);
      this.#board(s, [out, out + 0.2], [LEDGE_M - 0.06, LEDGE_M + 0.005], 1.05 + 0.6 * luck(13));
    }
    if (seed % 2 === 0) {
      const [x, y, z] = place(s, 0.5, LEDGE_DEEP_M + 0.02, 0.44);
      this.#box([x, y, z], [0.1, 0.96, 0.1], alongOf(s), 0.75);
    }
    for (const [t, joins] of [
      [0, s.joinsA],
      [1, s.joinsB],
    ] as const) {
      if (!joins) this.#end(s, t);
    }
  }

  /** Something half as high to get up by. */
  step(s: Stretch, seed: number): void {
    const luck = (n: number) => hash(seed, n + 40);
    const along = alongOf(s);
    const kind = luck(0);
    if (kind < 0.36) {
      const colour = luck(1) > 0.45 ? CRATE : PALE;
      const [wide, high] = [0.62 + 0.16 * luck(2), STEP_M - 0.08 * luck(3)];
      const spot = place(s, 0.5, LEDGE_DEEP_M + 0.19, 0);
      this.#crate(
        spot,
        along + (luck(4) - 0.5) * 0.14,
        [wide, high, 0.32],
        colour,
        0.85 + 0.5 * luck(5),
      );
    } else if (kind < 0.7) {
      const third = luck(1) - 0.5;
      for (const [t, up] of [
        [0.19, 0],
        [0.81, 0],
        [0.5 + 0.3 * third, 0.21],
      ] as const) {
        const spot = place(s, t, LEDGE_DEEP_M + 0.19, up + 0.12);
        const n = Math.round(t * 10);
        this.#bag(spot, along + (luck(n) - 0.5) * 0.3, 0.85 + 0.4 * luck(n + 20));
      }
    } else {
      const out = LEDGE_DEEP_M + 0.11;
      const spot = (t: number, up: number) => place(s, t, out, up);
      this.#box(spot(0.5, STEP_M - 0.03), [0.86, 0.06, 0.21], along, 1.3 + 0.4 * luck(1));
      for (const t of [0.18, 0.82]) {
        this.#box(spot(t, STEP_M / 2 - 0.05), [0.09, STEP_M, 0.09], along, 0.8);
      }
    }
  }

  /** Along a whole stretch, so that it meets the next one. Shows its front and its top. */
  #board(
    s: Stretch,
    [back, front]: readonly [number, number],
    [low, high]: readonly [number, number],
    shade: number,
    tilt = 0,
  ): void {
    const [a0, a1] = [place(s, 0, front, low + tilt), place(s, 0, front, high + tilt)];
    const [b0, b1] = [place(s, 1, front, low - tilt), place(s, 1, front, high - tilt)];
    this.#quad([a1, b1, b0, a0], TIMBER, shade);
    const [a2, b2] = [place(s, 0, back, high + tilt), place(s, 1, back, high - tilt)];
    this.#quad([a2, b2, b1, a1], TIMBER, shade);
  }

  /** What is behind the planks, where a shell has taken the next stretch away. */
  #end(s: Stretch, t: 0 | 1): void {
    const [low, high] = [0, LEDGE_M - 0.05];
    const [near, far] = [place(s, t, 0, low), place(s, t, LEDGE_DEEP_M - 0.03, low)];
    const [above, over] = [place(s, t, 0, high), place(s, t, LEDGE_DEEP_M - 0.03, high)];
    this.#quad(t === 0 ? [above, over, far, near] : [over, above, near, far], EARTH, 0.9);
  }

  /** It stands on `foot`. */
  #crate(
    [x, y, z]: Point,
    turn: number,
    [w, h, d]: readonly [number, number, number],
    colour: Colour,
    shade: number,
  ): void {
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const put = (at: number, up: number, size: Point, light: number, paint = colour) =>
      this.#box([x + cos * at, y + up, z + sin * at], size, turn, light, paint);
    put(0, h * 0.39, [w, h * 0.78, d], shade);
    put(0, h * 0.89, [w + 0.02, h * 0.22, d + 0.02], shade * 1.35);
    for (const side of [-1, 1]) {
      put(side * w * 0.36, h * 0.39, [0.07, h * 0.78, d + 0.05], shade * 0.75);
      put(side * w * 0.2, h * 0.78, [0.05, 0.1, d + 0.07], 1.2, IRON);
    }
  }

  /** A pillow: three rings and a lid. Its middle is at the point. */
  #bag([x, y, z]: Point, turn: number, shade: number): void {
    const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
    const first = this.#position.length / 3;
    const vertex = (u: number, up: number, v: number, out: number, rise: number, angle: number) => {
      const [px, pz] = [u * BAG[0] * 0.5, v * BAG[2] * 0.5];
      this.#position.push(x + px * cos - pz * sin, y + up * BAG[1] * 0.5, z + px * sin + pz * cos);
      const [nx, nz] = [Math.cos(angle) * out, Math.sin(angle) * out];
      this.#normal.push(nx * cos - nz * sin, rise, nx * sin + nz * cos);
      this.#colour.push(...BURLAP.map((c) => c * shade * (0.8 + 0.2 * rise)), 1);
    };
    // Bulges out to the corners.
    const full = (value: number) => Math.sign(value) * Math.sqrt(Math.abs(value));
    for (const [up, wide, rise] of [
      [-1, 0.8, -0.5],
      [0.1, 1, 0.2],
      [0.85, 0.74, 0.8],
    ] as const) {
      for (let i = 0; i < BAG_SIDES; i++) {
        const angle = ((i + 0.5) / BAG_SIDES) * Math.PI * 2;
        const [u, v] = [full(Math.cos(angle)) * wide, full(Math.sin(angle)) * wide];
        vertex(u, up, v, Math.sqrt(1 - rise * rise), rise, angle);
      }
    }
    vertex(0, 1, 0, 0, 1, 0);
    for (let i = 0; i < BAG_SIDES; i++) {
      const next = (i + 1) % BAG_SIDES;
      for (const ring of [0, BAG_SIDES]) {
        const [a, b] = [first + ring + i, first + ring + next];
        this.#index.push(a, a + BAG_SIDES, b, b, a + BAG_SIDES, b + BAG_SIDES);
      }
      const ring = first + 2 * BAG_SIDES;
      this.#index.push(ring + i, first + 3 * BAG_SIDES, ring + next);
    }
  }

  /** Corners go round clockwise for whoever looks at its front. */
  #quad(corners: readonly [Point, Point, Point, Point], colour: Colour, shade: number): void {
    const [a, b, c, d] = corners;
    const [ux, uy, uz] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const [vx, vy, vz] = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    const [nx, ny, nz] = [vy * uz - vz * uy, vz * ux - vx * uz, vx * uy - vy * ux];
    const length = Math.hypot(nx, ny, nz) || 1;
    const first = this.#position.length / 3;
    for (const corner of corners) {
      this.#position.push(...corner);
      this.#normal.push(nx / length, ny / length, nz / length);
      this.#colour.push(colour[0] * shade, colour[1] * shade, colour[2] * shade, 1);
    }
    this.#index.push(first, first + 2, first + 1, first, first + 3, first + 2);
  }

  /** `size` is along, up and across. `turn` is where along points on the map. */
  #box(
    [x, y, z]: Point,
    size: readonly number[],
    turn: number,
    shade: number,
    colour = TIMBER,
  ): void {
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
        this.#colour.push(colour[0] * shade, colour[1] * shade, colour[2] * shade, 1);
      }
      const flip = nx > 0 || nz < 0;
      const order = flip ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      this.#index.push(...(ny > 0 ? [0, 1, 2, 0, 2, 3] : order).map((i) => first + i));
    }
  }

  finish(): TimberMesh {
    const large = this.#position.length / 3 > 0xffff;
    return {
      position: this.#position.floats(),
      normal: this.#normal.floats(),
      colour: this.#colour.bytes(),
      index: large ? new Uint32Array(this.#index.floats()) : this.#index.indices(),
    };
  }
}

/** Where along points on the map. */
const alongOf = ({ a, b }: Stretch): number => Math.atan2(b[2] - a[2], b[0] - a[0]);

/** How long the front edge is. Corners take from it or add to it. */
export function frontOf(s: Stretch): number {
  const [p, q] = [place(s, 0, LEDGE_DEEP_M, 0), place(s, 1, LEDGE_DEEP_M, 0)];
  // To the right of the way along is into the trench.
  return (q[0] - p[0]) * s.normal[1] - (q[2] - p[2]) * s.normal[0];
}

/** A point some way along a stretch, away from the wall and above the floor. */
function place({ a, b, outA, outB }: Stretch, t: number, out: number, up: number): Point {
  const mix = (p: number, q: number) => p + (q - p) * t;
  return [
    mix(a[0] + outA[0] * out, b[0] + outB[0] * out),
    mix(a[1], b[1]) + up,
    mix(a[2] + outA[1] * out, b[2] + outB[1] * out),
  ];
}
