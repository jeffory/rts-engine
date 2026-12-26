import { expect, test } from "vitest";
import { lumps } from "./lumps.ts";

test("the lumps go on without a seam where they repeat", () => {
  const size = 32;
  const all = lumps(size);
  const at = (x: number, y: number, z: number) =>
    all[((z % size) * size + (y % size)) * size + (x % size)] ?? 0;
  /** How much they differ from one layer to the next, in each direction. */
  const steps = (from: number) => {
    let [x, y, z] = [0, 0, 0];
    for (let i = 0; i < size; i++) {
      for (let k = 0; k < size; k++) {
        x += Math.abs(at(from, i, k) - at(from + 1, i, k));
        y += Math.abs(at(i, from, k) - at(i, from + 1, k));
        z += Math.abs(at(i, k, from) - at(i, k, from + 1));
      }
    }
    return [x, y, z].map((sum) => sum / size ** 2);
  };
  const inside = [4, 11, 19, 26].flatMap(steps);
  for (const seam of steps(size - 1)) expect(seam).toBeLessThan(1.5 * Math.max(...inside));
  expect(Math.max(...all) - Math.min(...all)).toBeGreaterThan(150);
});
