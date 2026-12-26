/**
 * The ground as smoke lies on it: without trenches, craters and thin walls, which
 * it lies across instead of following each step. It is kept up to date a piece at
 * a time, so that a barrage does not cost a frame.
 */

import * as THREE from "three";
import type { Area, TerrainField } from "../../terrain/field.ts";

/** Cells along a side of a piece. */
const PIECE = 16;
const PIECES_PER_FRAME = 3;

type Join = (a: number, b: number) => number;
const most: Join = (a, b) => Math.max(a, b);
const least: Join = (a, b) => Math.min(a, b);
const sum: Join = (a, b) => a + b;
/** What is done one after the other with the cells round each one, and how many to each side. */
const STEPS = [
  [most, 2],
  [least, 4],
  [most, 2],
  [sum, 1],
] as const;
/** So far away the ground makes a difference. */
const MARGIN = STEPS.reduce((all, [, reach]) => all + reach, 0);

export class Level {
  texture = new THREE.DataTexture();
  /** Metres, for each cell. */
  heights = new Float32Array(0);
  size = 0;
  #halves = new Uint16Array(0);
  /** Pieces that have to be done again. */
  readonly #old = new Set<number>();

  /** Takes note of ground that has changed. All of it counts for another map. */
  changed(ground: TerrainField, areas: readonly Area[]): void {
    if (ground.size !== this.size) {
      this.#resize(ground.size);
      this.#smooth(ground, { x0: 0, z0: 0, x1: this.size, z1: this.size });
      return;
    }
    const last = Math.ceil(this.size / PIECE) - 1;
    for (const { x0, z0, x1, z1 } of areas) {
      const from = (v: number) => Math.max(0, Math.floor((v - MARGIN) / PIECE));
      const to = (v: number) => Math.min(last, Math.floor((v - 1 + MARGIN) / PIECE));
      for (let z = from(z0); z <= to(z1); z++) {
        for (let x = from(x0); x <= to(x1); x++) this.#old.add(z * (last + 1) + x);
      }
    }
  }

  /** Call once per drawn frame. */
  advance(ground: TerrainField): void {
    const wide = Math.ceil(this.size / PIECE);
    // After another map of the same size all of them are old.
    let left = Math.max(PIECES_PER_FRAME, Math.ceil(this.#old.size / 8));
    for (const piece of this.#old) {
      if (left-- === 0) break;
      this.#old.delete(piece);
      const [x0, z0] = [(piece % wide) * PIECE, Math.floor(piece / wide) * PIECE];
      const to = (v: number) => Math.min(this.size, v + PIECE);
      this.#smooth(ground, { x0, z0, x1: to(x0), z1: to(z0) });
    }
  }

  at(x: number, z: number): number {
    const cell = (v: number) => Math.min(this.size - 1, Math.max(0, Math.floor(v)));
    return this.heights[cell(z) * this.size + cell(x)] ?? 0;
  }

  #resize(size: number): void {
    this.size = size;
    this.#old.clear();
    this.heights = new Float32Array(size * size);
    this.#halves = new Uint16Array(size * size);
    this.texture.dispose();
    this.texture = new THREE.DataTexture(
      this.#halves,
      size,
      size,
      THREE.RedFormat,
      THREE.HalfFloatType,
    );
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.unpackAlignment = 1;
  }

  #smooth(ground: TerrainField, area: Area): void {
    const { size } = this;
    const x0 = Math.max(0, area.x0 - MARGIN);
    const z0 = Math.max(0, area.z0 - MARGIN);
    const wide = Math.min(size, area.x1 + MARGIN) - x0;
    const deep = Math.min(size, area.z1 + MARGIN) - z0;
    let values = new Float32Array(wide * deep);
    for (let z = 0; z < deep; z++) {
      for (let x = 0; x < wide; x++) {
        values[z * wide + x] = (ground.height[(z0 + z) * size + x0 + x] ?? 0) / 100;
      }
    }
    for (const [join, reach] of STEPS) {
      values = spread(values, wide, wide, deep, 1, reach, join);
      values = spread(values, deep, wide, deep, wide, reach, join);
    }
    const count = (2 * STEPS[3][1] + 1) ** 2;
    for (let z = area.z0; z < area.z1; z++) {
      for (let x = area.x0; x < area.x1; x++) {
        const height = (values[(z - z0) * wide + x - x0] ?? 0) / count;
        this.heights[z * size + x] = height;
        this.#halves[z * size + x] = THREE.DataUtils.toHalfFloat(height);
      }
    }
    this.texture.needsUpdate = true;
  }
}

/** Joins every value with those on both sides of it, along rows or along columns. */
function spread(
  values: Float32Array,
  long: number,
  wide: number,
  deep: number,
  step: number,
  reach: number,
  join: Join,
): Float32Array<ArrayBuffer> {
  const next = new Float32Array(wide * deep);
  for (let i = 0; i < next.length; i++) {
    const at = step === 1 ? i % wide : Math.floor(i / wide);
    let all = values[i + (Math.max(0, at - reach) - at) * step] as number;
    for (let k = 1 - reach; k <= reach; k++) {
      const to = Math.min(long - 1, Math.max(0, at + k));
      all = join(all, values[i + (to - at) * step] as number);
    }
    next[i] = all;
  }
  return next;
}
