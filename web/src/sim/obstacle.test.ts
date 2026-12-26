import { expect, test } from "vitest";
import { obstacleIn, stays } from "./obstacle.ts";

test("one word says what is in the way", () => {
  expect(obstacleIn(0)).toBeUndefined();
  expect(obstacleIn(1 | (3 << 3))).toEqual({ why: "leaves", kind: 2 });
  expect(obstacleIn(3 | (1 << 3))).toEqual({ why: "enemy", kind: 0 });
  expect(obstacleIn(4)).toEqual({ why: "wreck", kind: -1 });
});

test("only those who leave are worth waiting for", () => {
  expect([0, 1, 2, 3, 4].map((word) => stays(obstacleIn(word)))).toEqual([
    false,
    false,
    true,
    true,
    true,
  ]);
});
