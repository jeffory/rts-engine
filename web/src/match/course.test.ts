import { expect, test } from "vitest";
import { apart, areaOf, numbered } from "./course.ts";

const steps = [
  { tick: 0, ours: 0, theirs: 0 },
  { tick: 100, ours: 2, theirs: 1 },
  { tick: 300, ours: 4, theirs: 0 },
];

test("ours go up from the line of time and theirs down, in steps", () => {
  expect(areaOf(steps, "ours", 400, 4)).toBe("M0 0H0.0V0.0H250.0V-30.0H750.0V-60.0H1000V0Z");
  expect(areaOf(steps, "theirs", 400, 4)).toBe("M0 0H0.0V0.0H250.0V15.0H750.0V0.0H1000V0Z");
});

test("of two moments that are too close together the last one is written", () => {
  const all = [{ tick: 100 }, { tick: 120 }, { tick: 300 }];
  expect(apart(all, 400)).toEqual([{ tick: 120 }, { tick: 300 }]);
  expect(apart([], 400)).toEqual([]);
});

test("in a short match every minute has its number, and otherwise every fifth", () => {
  expect(numbered(4200)).toEqual([0, 1, 2, 3]);
  expect(numbered(13_760)).toEqual([0, 5, 10]);
  expect(numbered(6050)).toEqual([0, 1, 2, 3, 4]);
});
