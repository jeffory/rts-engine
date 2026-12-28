/** Lays the pictures of several parts out in one. */

import sharp from "sharp";
import type { Spot } from "./model-parts.ts";

interface Picture {
  picture: Uint8Array;
  /** How many pixels wide and high it gets. */
  side: number;
  /** More than 1 makes what is dark lighter, and leaves what is light alone. */
  lighter?: number;
}

/**
 * Each side has to fit into the largest one a whole number of times. `columns`
 * is how many of the largest are next to each other.
 */
export async function atlas(all: readonly Picture[], columns: number) {
  const { places, width, height } = laidOut(
    all.map(({ side }) => side),
    columns,
  );
  const pictures = await Promise.all(
    places.map(async ({ left, top, side }, i) => {
      const { picture, lighter = 1 } = all[i] ?? {};
      const raw = sharp(picture).removeAlpha().resize(side, side).raw();
      const pixels = await raw.toBuffer();
      for (const [at, value] of pixels.entries()) {
        pixels[at] = Math.round(255 * (value / 255) ** (1 / lighter));
      }
      return { input: pixels, raw: { width: side, height: side, channels: 3 as const }, left, top };
    }),
  );
  const empty = { width, height, channels: 3, background: "#555" } as const;
  const image = await sharp({ create: empty }).composite(pictures).jpeg({ quality: 88 }).toBuffer();
  const spots = places.map(
    ({ left, top, side }): Spot => ({
      left: left / width,
      top: top / height,
      across: side / width,
      down: side / height,
    }),
  );
  return { image, spots, width, height };
}

/** Finds a place for each picture, in rows and in the order that they come in. */
function laidOut(sides: readonly number[], most: number) {
  const [unit, largest] = [Math.min(...sides), Math.max(...sides)];
  const columns = Math.min(most, sides.length) * (largest / unit);
  const taken = new Set<string>();
  const places = sides.map((side) => {
    const cells = side / unit;
    const all = Array.from({ length: cells * cells }, (_, i) => [i % cells, Math.floor(i / cells)]);
    for (let at = 0; ; at++) {
      const [x, y] = [at % columns, Math.floor(at / columns)];
      const own = all.map(([dx = 0, dy = 0]) => [x + dx, y + dy] as const);
      if (own.some(([x, y]) => x >= columns || taken.has(`${x} ${y}`))) continue;
      for (const [x, y] of own) taken.add(`${x} ${y}`);
      return { left: x * unit, top: y * unit, side };
    }
  });
  const height = Math.max(...places.map(({ top, side }) => top + side));
  return { places, width: columns * unit, height };
}
