import { describe, expect, test } from "vitest";
import { nearestOn, type Section } from "./trenches.ts";

/** A metre of trench that runs east. */
const section = (x: number, z: number, state: Section["state"] = "open"): Section => {
  return { x, z, heading: Math.PI / 2, state, left: 1.6, obstacle: undefined };
};

describe("the nearest point on a planned trench", () => {
  const plan = [section(10.5, 20), section(11.5, 20), section(12.5, 20)];

  test("is on its middle line", () => {
    const [x = 0, z = 0] = nearestOn(plan, 11.2, 21.5, 2.5) ?? [];
    expect(x).toBeCloseTo(11.2, 6);
    expect(z).toBeCloseTo(20, 6);
  });

  test("is its end for somebody beyond that", () => {
    const [x = 0, z = 0] = nearestOn(plan, 14, 20.5, 2.5) ?? [];
    expect(x).toBeCloseTo(13, 6);
    expect(z).toBeCloseTo(20, 6);
  });

  test("is not found if it is too far away, or cannot be dug", () => {
    expect(nearestOn(plan, 11, 23, 2.5)).toBeUndefined();
    expect(nearestOn([section(10.5, 20, "blocked")], 10.5, 20, 2.5)).toBeUndefined();
    expect(nearestOn([], 0, 0, 2.5)).toBeUndefined();
  });
});
