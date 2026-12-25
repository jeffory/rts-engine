/** Paints the ground for the minimap, one pixel for each cell. */

import { type Area, Surface, type TerrainField } from "../terrain/field.ts";

/** By number of the surface. Muted, so that units stand out. */
const COLOURS: Readonly<Record<number, number>> = {
  [Surface.Soil]: 0x7d6c53,
  [Surface.Grass]: 0x746a49,
  [Surface.Rock]: 0x8a7a64,
  [Surface.Spoil]: 0x816c50,
  [Surface.Trench]: 0x3a2e22,
  [Surface.Masonry]: 0xefe4cc,
  [Surface.Scorched]: 0x5d4d3c,
  [Surface.Structure]: 0x5a4c3a,
  [Surface.Wreck]: 0x211c17,
};

/** The light comes from the north-west and falls on slopes as if they were steeper. */
const [WEST, UP, NORTH] = [0.55, 0.68, 0.49];
const STEEPER = 3.4;
/** The height at which half of the possible difference in tone is used up. */
const HALF_TONE_CM = 700;
const TONE = 0.5;
/** A hole this deep loses the most light. */
const DEEP_CM = 200;
const DEEP_SHADE = 0.45;

/** Cells whose picture depends on the height of the ones in an area. */
export function grown({ x0, z0, x1, z1 }: Area, size: number): Area {
  return {
    x0: Math.max(0, x0 - 1),
    z0: Math.max(0, z0 - 1),
    x1: Math.min(size, x1 + 1),
    z1: Math.min(size, z1 + 1),
  };
}

/** `pixels` holds the whole map, with red, green, blue and alpha for each cell. */
export function paintGround(ground: TerrainField, area: Area, pixels: Uint8ClampedArray): void {
  const last = ground.size - 1;
  for (let z = area.z0; z < area.z1; z++) {
    for (let x = area.x0; x < area.x1; x++) {
      const cell = ground.index(x, z);
      const west = ground.bareHeight(x > 0 ? cell - 1 : cell);
      const east = ground.bareHeight(x < last ? cell + 1 : cell);
      const north = ground.bareHeight(z > 0 ? cell - ground.size : cell);
      const south = ground.bareHeight(z < last ? cell + ground.size : cell);
      // Metres that it rises over two cells, as steep as it is made to look.
      const alongX = ((east - west) / 200) * STEEPER;
      const alongZ = ((south - north) / 200) * STEEPER;
      const facing = UP + alongX * WEST + alongZ * NORTH;
      const lit = Math.max(0, facing) / Math.sqrt(1 + alongX * alongX + alongZ * alongZ);

      const height = ground.bareHeight(cell);
      const tone = 1 + (TONE * height) / (Math.abs(height) + HALF_TONE_CM);
      const hole = Math.max(0, (ground.original[cell] ?? 0) - height);
      const shade = 1 - DEEP_SHADE * Math.min(1, hole / DEEP_CM);

      const light = (0.4 + (0.6 * lit) / UP) * tone * shade;
      const colour = COLOURS[ground.surface[cell] ?? 0] ?? 0;
      const at = cell * 4;
      pixels[at] = (colour >> 16) * light;
      pixels[at + 1] = ((colour >> 8) & 0xff) * light;
      pixels[at + 2] = (colour & 0xff) * light;
      pixels[at + 3] = 255;
    }
  }
}
