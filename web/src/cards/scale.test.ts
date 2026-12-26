import { describe, expect, test } from "vitest";
import { spread } from "./scale.ts";

const gaps = (at: readonly number[]) => at.slice(1).map((one, i) => one - (at[i] ?? 0));

describe("labels on a scale", () => {
  test("stay where they belong if there is room", () => {
    expect(spread([3, 8, 10], 1.5)).toEqual([3, 8, 10]);
    expect(spread([], 1.5)).toEqual([]);
  });

  test("move apart as little as possible if there is none", () => {
    expect(spread([10, 10], 2)).toEqual([9, 11]);
    expect(spread([10, 11, 20], 2)).toEqual([9.5, 11.5, 20]);
  });

  test("push others along, and never change places", () => {
    const at = spread([5, 6, 6, 7.5, 12], 2);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    for (const gap of gaps(at)) expect(gap).toBeGreaterThanOrEqual(2 - 1e-9);
    expect(at.at(-1)).toBeCloseTo(12);
  });

  test("keep the order that they came in", () => {
    expect(spread([10, 2, 10], 2)).toEqual([9, 2, 11]);
  });

  test("do not go below the end of the scale", () => {
    expect(spread([0, 0.5], 2)).toEqual([0, 2]);
  });
});
