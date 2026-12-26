import { expect, test } from "vitest";
import { leftOf } from "./last-seen.ts";

test("a mark runs out in half a minute", () => {
  const mark = { unit: 1, kind: 0, x: 0, z: 0, tick: 100 };
  expect(leftOf(mark, 100)).toBe(1);
  expect(leftOf(mark, 400)).toBe(0.5);
  expect(leftOf(mark, 700)).toBe(0);
  expect(leftOf(mark, 900)).toBe(0);
});
