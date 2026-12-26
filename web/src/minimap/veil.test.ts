import { expect, test } from "vitest";
import { paintVeil } from "./veil.ts";

test("seen ground is lighter on the minimap, the rest is darker, and the edge shows", () => {
  const cells = [255, 135, 128, 120, 0];
  const pixels = new Uint8ClampedArray(4 * cells.length);
  paintVeil(Uint8Array.from(cells.flatMap((cell) => [cell, 0])), pixels);
  const [seen, inside, edge, outside, hidden] = cells.map((_, i) => [
    ...pixels.subarray(4 * i, 4 * i + 4),
  ]);
  expect(seen).toEqual([246, 222, 176, 74]);
  expect(hidden).toEqual([8, 10, 14, 130]);
  expect(inside?.[3]).toBeGreaterThan(20);
  expect(edge?.[3]).toBeGreaterThan(20);
  expect(outside?.[3]).toBeLessThan(15);
});
