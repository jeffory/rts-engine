import { describe, expect, test } from "vitest";
import { nearestOn, type Section, type Trench, toDigBy, trenchAt } from "./trenches.ts";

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

describe("the trench below a click", () => {
  const trench = (id: number, ...sections: Section[]): Trench => {
    return {
      id,
      owner: 0,
      finished: true,
      wall: false,
      wire: false,
      mines: false,
      percent: 90,
      sections,
    };
  };
  const whole = trench(1, section(10.5, 20, "done"), section(11.5, 20, "done"));
  const damaged = trench(2, section(20.5, 20, "done"), section(21.5, 20));

  test("is one that has something to dig there", () => {
    expect(trenchAt([whole, damaged], 21.5, 21)?.id).toBe(2);
  });

  test("is none where it is whole, or far from the damage", () => {
    expect(trenchAt([whole, damaged], 10.5, 20)).toBeUndefined();
    expect(trenchAt([whole, damaged], 19.5, 20)).toBeUndefined();
  });
});

test("a player has plans to dig and trenches to mend, each at the place of the work", () => {
  const long = Array.from({ length: 160 }, (_, i) => section(i, 20, i < 3 ? "open" : "done"));
  const trench = (id: number, owner: number, finished: boolean): Trench => {
    return {
      id,
      owner,
      finished,
      wall: false,
      wire: false,
      mines: false,
      percent: 90,
      sections: long,
    };
  };
  const all = [trench(1, 0, false), trench(2, 0, true), trench(3, 1, true), trench(4, -1, true)];
  const ours = toDigBy(all, 0);
  expect(ours.map(({ id }) => id)).toEqual([1, 2]);
  expect(ours.map(({ sections }) => sections.length)).toEqual([160, 3]);
});
