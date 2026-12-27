/** Dashed rings on the ground round the places where units fall back to. */

import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks } from "./ground-marks.ts";

export interface Ring {
  x: number;
  z: number;
  radius: number;
}

const PALE = 0xf2ead2;
/** The length of a dash with the gap behind it. */
const DASH_M = 2.6;
const WIDE_M = 0.22;

export class RefugeMarks {
  readonly #dashes: GroundMarks;
  readonly object;
  #shown: readonly Ring[] = [];

  constructor(ground: TerrainField) {
    this.#dashes = new GroundMarks(dashShape(), ground, 256, 0.75);
    this.object = this.#dashes.object;
  }

  /** What is shown now, for tests. */
  get shown(): readonly Ring[] {
    return this.#shown;
  }

  show(rings: readonly Ring[]): void {
    this.#shown = rings;
    this.#dashes.start();
    for (const { x, z, radius } of rings) {
      const count = Math.round((2 * Math.PI * radius) / DASH_M);
      for (let i = 0; i < count; i++) {
        const turn = (i / count) * 2 * Math.PI;
        const [dx, dz] = [Math.sin(turn) * radius, -Math.cos(turn) * radius];
        this.#dashes.add(x + dx, z + dz, turn + Math.PI / 2, WIDE_M, DASH_M * 0.45, PALE);
      }
    }
    this.#dashes.finish();
  }
}
