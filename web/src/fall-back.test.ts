import { expect, test } from "vitest";
import { placesOf } from "./fall-back.ts";
import { middlesOf } from "./sight/squad-signs.ts";

const refuge = { x: 60, z: 108, radius: 16, edge: { x: 60, z: 108 }, chosen: false };

test("the place is marked when somebody thinks about it, and not all the time", () => {
  expect(placesOf(undefined, true, undefined)).toEqual([]);
  expect(placesOf(refuge, false, undefined)).toEqual([]);
  expect(placesOf(refuge, true, undefined)).toMatchObject([{ x: 60, z: 108, radius: 16 }]);
});

test("while another one is being chosen only that one is marked", () => {
  const at = { x: 20, z: 30 };
  expect(placesOf(refuge, true, at)).toEqual([{ ...at, radius: 16, words: "" }]);
});

test("a sign is above the middle of those who are left", () => {
  const frame = {
    count: 3,
    unitIds: Int32Array.of(4, 7, 7),
    x: Float32Array.of(1, 10, 20),
    z: Float32Array.of(1, 40, 60),
  };
  const middles = middlesOf(new Set([7, 9]), frame);
  expect([...middles]).toEqual([[7, { x: 15, z: 50, count: 2 }]]);
});
