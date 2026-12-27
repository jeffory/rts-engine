/** Reads the answers to `harm` and `open_to` from `crates/sim/src/query.rs`. */

import type { Ground } from "../input/facing.ts";

const HARMS = ["nothing", "little", "well"] as const;
const CATCHES = [undefined, "walls", "elsewhere"] as const;
const CHARGES = [undefined, "weak", "now"] as const;

export type Harm = (typeof HARMS)[number];

/** How well units could hurt an enemy. */
export interface Chance {
  harm: Harm;
  /**
   * They have to go right up to the walls that the enemy is behind, or they
   * could from somewhere else but would not go there.
   */
  catch: (typeof CATCHES)[number];
  /**
   * The enemy is in a trench, and they would charge into it, or are too weak
   * for that and would stay outside.
   */
  charge?: (typeof CHARGES)[number];
}

export function decodeChance(buffer: ArrayBuffer): Chance | undefined {
  const [harm = -1, about = 0, charge = 0] = new Int32Array(buffer);
  const how = HARMS[harm];
  return how && { harm: how, catch: CATCHES[about], charge: CHARGES[charge] };
}

/** The cells of the ground that some units can get to. */
export class OpenGround {
  readonly #cells: Int32Array;
  readonly #size: number;

  constructor(buffer: ArrayBuffer) {
    this.#cells = new Int32Array(buffer);
    this.#size = Math.sqrt(this.#cells.length * 32);
  }

  /** Whether the middle of one of them is this close to a point, in metres. */
  near({ x, z }: Ground, within: number): boolean {
    for (let row = Math.floor(z - within); row <= z + within; row++) {
      for (let column = Math.floor(x - within); column <= x + within; column++) {
        const near = Math.hypot(column + 0.5 - x, row + 0.5 - z) <= within;
        if (near && this.#has(column, row)) return true;
      }
    }
    return false;
  }

  #has(x: number, z: number): boolean {
    if (x < 0 || z < 0 || x >= this.#size || z >= this.#size) return false;
    const cell = z * this.#size + x;
    return ((this.#cells[cell >> 5] ?? 0) & (1 << (cell & 31))) !== 0;
  }
}
