import { expect, test } from "vitest";
import { pickGround } from "./pick.ts";
import { simulate } from "./testing.ts";

const down = (from: [number, number, number], to: [number, number, number]) => {
  const d = to.map((v, i) => v - (from[i] ?? 0));
  const length = Math.hypot(...d);
  return { from, direction: d.map((v) => v / length) as [number, number, number] };
};

test("finds the ground under a slanting ray", async () => {
  const { field } = await simulate({ base: "broken_ridge" });
  const [x, z] = [130, 160];
  const ray = down([130, 60, 210], [x, field.heightAt(x, z), z]);
  const hit = pickGround(field, ray.from, ray.direction);
  expect(hit?.x).toBeCloseTo(x, 1);
  expect(hit?.z).toBeCloseTo(z, 1);
});

test("stops at the first thing in the way", async () => {
  const wall = {
    line_cm: [
      [1050, 3050],
      [5050, 3050],
    ],
    height_cm: 1000,
  };
  const { field } = await simulate({ size_m: 64, walls: [wall] });
  const ray = down([30, 3, 50], [30, 0, 20]);
  expect(pickGround(field, ray.from, ray.direction)?.z).toBeCloseTo(31, 0);
});

test("finds nothing in the sky or beside the map", async () => {
  const { field } = await simulate({ size_m: 64 });
  expect(pickGround(field, [32, 20, 32], [0, 0.1, -1])).toBeUndefined();
  expect(pickGround(field, [32, 20, 32], [0.99, -0.1, 0])).toBeUndefined();
});
