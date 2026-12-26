import { expect, test } from "vitest";
import { shadowOf } from "./smoke-marks.ts";

const degrees = (radians: number) => Math.round((radians * 180) / Math.PI);

test("what smoke hides lies between the outermost looks past it", () => {
  const [left, right] = shadowOf([{ x: 0, z: -10, wide: 5 }], { x: 0, z: 0 });
  // One can still look through a metre and a half of its rim.
  expect([degrees(left?.turn ?? 0), degrees(right?.turn ?? 0)]).toEqual([-28, 28]);
  // It begins where such a look touches the cloud.
  expect(left?.from).toBeCloseTo(Math.sqrt(75));
});

test("several clouds hide what is behind any of them, all round the compass", () => {
  // South, where a turn goes over from 180 to -180 degrees.
  const clouds = [-6, 0, 6].map((x) => ({ x, z: 20, wide: 5 }));
  const [left, right] = shadowOf(clouds, { x: 0, z: 0 });
  const wide = (right?.turn ?? 0) - (left?.turn ?? 0);
  expect(degrees(wide)).toBeGreaterThan(55);
  expect(degrees(wide)).toBeLessThan(65);
});
