import { describe, expect, test } from "vitest";
import { piecesOf, segments, strengthOf } from "./health-bars.ts";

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

test("what goes along with a unit has a short piece of its own at the end", () => {
  const alone = piecesOf({ members: 2, health: [100, 50], companion: undefined }, 63);
  expect(alone.map(({ left, filled }) => [left, filled])).toEqual([
    [0, 31],
    [32, 16],
  ]);
  const team = piecesOf({ members: 2, health: [100, 50], companion: 80 }, 63);
  expect(team).toHaveLength(3);
  const [first, second, drone] = team;
  expect(first?.width).toBe(second?.width);
  expect(drone?.width).toBeLessThan(0.7 * (first?.width ?? 0));
  expect((drone?.left ?? 0) + (drone?.width ?? 0)).toBe(63);
  // Further from the people than they are from each other.
  expect((drone?.left ?? 0) - (second?.left ?? 0) - (second?.width ?? 0)).toBeGreaterThan(1);
  // Once it is lost, its place is empty.
  expect(piecesOf({ members: 2, health: [100, 50], companion: 0 }, 63)).toEqual(team.slice(0, 2));
});

test("the strength of a unit counts those it has lost", () => {
  expect(strengthOf([100, 50], 4)).toBe(37.5);
  expect(strengthOf([40], 1)).toBe(40);
});
