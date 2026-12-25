import { describe, expect, test } from "vitest";
import { segments, strengthOf } from "./health-bars.ts";

describe("segments", () => {
  test("gives everyone a part of the bar, with a gap in between", () => {
    const parts = segments([100, 100, 100, 100], 4, 59);
    expect(parts.map(({ left }) => left)).toEqual([0, 15, 30, 45]);
    expect(parts.map(({ width }) => width)).toEqual([14, 14, 14, 14]);
  });

  test("puts the wounded last and leaves the rest of the bar to the dead", () => {
    const parts = segments([50, 100], 4, 59);
    expect(parts).toEqual([
      { left: 0, width: 14, filled: 14 },
      { left: 15, width: 14, filled: 7 },
    ]);
  });

  test("always shows that somebody is still alive", () => {
    expect(segments([1], 8, 63)[0]?.filled).toBe(1);
  });

  test("is one long bar for a vehicle", () => {
    expect(segments([25], 1, 60)).toEqual([{ left: 0, width: 60, filled: 15 }]);
  });
});

test("the strength of a unit counts those it has lost", () => {
  expect(strengthOf([100, 50], 4)).toBe(37.5);
  expect(strengthOf([40], 1)).toBe(40);
});
