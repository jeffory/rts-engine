import { describe, expect, test } from "vitest";
import { clearAway, sameClearings } from "./clearings.ts";

/** Something that is there once, turned and twice as large. */
const one = (x: number, z: number) => [0, 0, -2, 0, 0, 2, 0, 0, 2, 0, 0, 0, x, 3, z, 1];
const size = (places: Float32Array, i: number) =>
  Math.hypot(...places.subarray(16 * i, 16 * i + 3));

describe("where somebody digs a hole", () => {
  test("no grass stands any more, and all around it stays", () => {
    const places = Float32Array.from([...one(10, 10), ...one(12, 10), ...one(14, 10)]);
    expect(clearAway(places, [{ x: 10, z: 10, radius: 2.5 }])).toBe(true);
    expect([0, 1, 2].map((i) => size(places, i))).toEqual([0, 0, 2]);
    // The graphics card gets it again only if something has changed.
    expect(clearAway(places, [{ x: 10, z: 10, radius: 2.5 }])).toBe(false);
    expect(clearAway(places, [])).toBe(false);
  });

  test("it is not looked at again before the hole is a good deal wider", () => {
    const hole = { x: 10, z: 10, radius: 1 };
    expect(sameClearings([hole], [{ ...hole, radius: 1.05 }])).toBe(true);
    expect(sameClearings([hole], [{ ...hole, radius: 1.3 }])).toBe(false);
    expect(sameClearings([hole], [{ ...hole, x: 11 }])).toBe(false);
    expect(sameClearings([hole], [])).toBe(false);
    expect(sameClearings([], [])).toBe(true);
  });
});
