/**
 * The ground on the minimap, cut into the glass: contour lines of the hills, and
 * on them whatever people have built, dug and blown up. One pixel for each cell,
 * all of one colour and more or less clear.
 */

import { type Area, Surface, type TerrainField } from "../terrain/field.ts";

/** The colour of all marks, `--line` in `sight.css`. */
const LINE = [246, 241, 226] as const;

/** In metres of height, from one line to the next. Every one of the second kind is strong. */
const [STEP, STRONG_STEP] = [1.5, 5];
/** In cells. */
const [WIDTH, STRONG_WIDTH] = [0.6, 0.9];
const [CLEAR, STRONG] = [0.45, 0.8];
/** On ground this level no line is drawn, as it would be a stain. In metres per metre. */
const LEVEL = 0.11;
/** Slopes between these two get less and less room for lines, and a tone instead. */
const [STEEP, SHEER] = [1.1, 2.3];
const STEEP_TONE = 0.2;

/** How clear each surface is without lines. The marks of units have to stand out. */
const TONES: Readonly<Record<number, number>> = {
  [Surface.Rock]: 0.07,
  [Surface.Spoil]: 0.14,
  [Surface.Trench]: 1,
  [Surface.Masonry]: 0.9,
  [Surface.Scorched]: 0.22,
  [Surface.Wreck]: 0.45,
  [Surface.LowWall1]: 0.3,
  [Surface.LowWall2]: 0.5,
  [Surface.LowWall3]: 0.7,
  [Surface.BrokenWall0]: 0.14,
  [Surface.BrokenWall1]: 0.3,
  [Surface.BrokenWall2]: 0.5,
  // Fainter than a wall, as it is two cells wide and can be crossed.
  [Surface.Wire1]: 0.2,
  [Surface.Wire2]: 0.4,
  [Surface.FlatWire]: 0.14,
};
/** A hole this deep is the clearest that a crater gets, by so much. */
const DEEP_CM = 200;
const DEEP_TONE = 0.4;

const limit = (v: number) => Math.min(1, Math.max(0, v));

/** Evens out what is smaller than a line, along one axis. */
function smooth(from: Float32Array, to: Float32Array, size: number, along: number): void {
  const across = along === 1 ? size : 1;
  for (let line = 0; line < size; line++) {
    const start = line * across;
    const at = (i: number) => from[start + Math.min(size - 1, Math.max(0, i)) * along] ?? 0;
    for (let i = 0; i < size; i++) {
      to[start + i * along] =
        (at(i - 2) + 4 * at(i - 1) + 6 * at(i) + 4 * at(i + 1) + at(i + 2)) / 16;
    }
  }
}

/** The contour lines of the ground as it was before the battle. */
export class Contours {
  /** 0 to 1 for each cell. */
  clear = new Float32Array(0);
  #heights = new Int16Array(0);
  #size = 0;

  /** Returns what has to be painted again: more than `areas` if this is another map. */
  update({ size, original }: TerrainField, areas: readonly Area[]): readonly Area[] {
    const known = this.#size === size && areas.every((area) => this.#isKnown(original, area));
    if (known) return areas;
    this.#size = size;
    this.#heights = original.slice();
    this.#draw();
    return [{ x0: 0, z0: 0, x1: size, z1: size }];
  }

  #isKnown(original: Int16Array, { x0, z0, x1, z1 }: Area): boolean {
    for (let z = z0; z < z1; z++) {
      for (let cell = z * this.#size + x0; cell < z * this.#size + x1; cell++) {
        if (original[cell] !== this.#heights[cell]) return false;
      }
    }
    return true;
  }

  #draw(): void {
    const size = this.#size;
    let heights = Float32Array.from(this.#heights, (cm) => cm / 100);
    let other = new Float32Array(heights.length);
    for (const along of [1, size, 1, size]) {
      smooth(heights, other, size, along);
      [heights, other] = [other, heights];
    }
    this.clear = new Float32Array(heights.length);
    const last = size - 1;
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const cell = z * size + x;
        const height = heights[cell] ?? 0;
        const at = (dx: number, dz: number) =>
          heights[
            Math.min(last, Math.max(0, z + dz)) * size + Math.min(last, Math.max(0, x + dx))
          ] ?? 0;
        const slope = Math.hypot(at(1, 0) - at(-1, 0), at(0, 1) - at(0, -1)) / 2;
        const line = (step: number, width: number) => {
          const away =
            (Math.abs(height / step - Math.round(height / step)) * step) / (slope + 1e-6);
          return limit(width / 2 + 0.5 - away) * limit(slope / LEVEL);
        };
        const steep = limit((slope - STEEP) / (SHEER - STEEP));
        this.clear[cell] = Math.max(
          line(STEP, WIDTH) * CLEAR * (1 - 0.7 * steep),
          line(STRONG_STEP, STRONG_WIDTH) * STRONG,
          steep * STEEP_TONE,
        );
      }
    }
  }
}

/** `pixels` holds the whole map, with red, green, blue and alpha for each cell. */
export function paintGround(
  ground: TerrainField,
  { clear }: Pick<Contours, "clear">,
  { x0, z0, x1, z1 }: Area,
  pixels: Uint8ClampedArray,
): void {
  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) {
      const cell = ground.index(x, z);
      const surface = ground.surface[cell] ?? 0;
      const hole = Math.max(0, (ground.original[cell] ?? 0) - ground.bareHeight(cell));
      const deep = surface === Surface.Scorched ? DEEP_TONE * limit(hole / DEEP_CM) : 0;
      const at = cell * 4;
      [pixels[at], pixels[at + 1], pixels[at + 2]] = LINE;
      pixels[at + 3] = 255 * Math.max(clear[cell] ?? 0, (TONES[surface] ?? 0) + deep);
    }
  }
}
