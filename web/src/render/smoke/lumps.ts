/** Lumps like those of a cauliflower, which the surface of smoke is made of. */

/** Points along each side. It repeats in all three directions. */
export const LUMPS_SIZE = 64;
/** Cells along a side of the large, the middle and the small lumps, and how much each counts. */
const LAYERS = [
  { cells: 5, share: 0.58 },
  { cells: 10, share: 0.29 },
  { cells: 20, share: 0.13 },
] as const;

/** One byte for each point, row by row and layer by layer. */
export function lumps(size = LUMPS_SIZE): Uint8Array<ArrayBuffer> {
  let seed = 7;
  const dice = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  const sums = new Float32Array(size ** 3);
  for (const { cells, share } of LAYERS) {
    // Every cell has a point somewhere in it. A lump is highest right there.
    const points = Float32Array.from({ length: 3 * cells ** 3 }, dice);
    let i = 0;
    for (let z = 0; z < size; z++) {
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const best = nearest(
            points,
            cells,
            (x * cells) / size,
            (y * cells) / size,
            (z * cells) / size,
          );
          sums[i] = (sums[i] as number) + share * Math.max(0, 1 - Math.sqrt(best));
          i++;
        }
      }
    }
  }
  return Uint8Array.from(sums, (sum) => 255 * Math.min(1, Math.max(0, sum * 1.35 - 0.12)));
}

const NEXT_TO = [0, -1, 1] as const;

/** How far it is to the nearest of the points, squared. */
function nearest(points: Float32Array, cells: number, x: number, y: number, z: number): number {
  const [cx, cy, cz] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  let best = 9;
  for (const k of NEXT_TO) {
    // Nothing in there can be nearer than its side is.
    const deep = aside(z - cz, k);
    if (deep >= best) continue;
    const layer = ((cz + k + cells) % cells) * cells;
    for (const j of NEXT_TO) {
      const low = deep + aside(y - cy, j);
      if (low >= best) continue;
      const row = (layer + ((cy + j + cells) % cells)) * cells;
      for (const i of NEXT_TO) {
        if (low + aside(x - cx, i) >= best) continue;
        const at = 3 * (row + ((cx + i + cells) % cells));
        const ox = cx + i + (points[at] as number) - x;
        const oy = cy + j + (points[at + 1] as number) - y;
        const oz = cz + k + (points[at + 2] as number) - z;
        best = Math.min(best, ox * ox + oy * oy + oz * oz);
      }
    }
  }
  return best;
}

/** How far it is from a place in a cell to the cell `off` from it, squared. */
function aside(at: number, off: -1 | 0 | 1): number {
  const far = off === 0 ? 0 : off < 0 ? at : 1 - at;
  return far * far;
}
