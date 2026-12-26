import { beforeAll, expect, test } from "vitest";
import { buildChunk } from "../terrain/mesher.ts";
import { simulate } from "../terrain/testing.ts";
import { LEDGE_DEEP_M } from "../terrain/timber.ts";
import { Ledges } from "./ledges.ts";
import { during, fallFrom } from "./trench-fall.ts";

const ledges = new Ledges();
beforeAll(async () => {
  const line = [
    [1000, 4830],
    [8600, 4830],
  ];
  const { field } = await simulate({ size_m: 96, trenches: [line] });
  for (let i = 0; i < 9; i++) ledges.replace(i, buildChunk(field, i).ledge);
});

/** On the northern ledge, or on the floor. */
const place = (up: number) => ({
  x: 40,
  z: up ? 47.45 : 48,
  y: -1.6 + up,
  floor: -1.6,
  up,
  climbed: up,
  wall: 0,
  between: true,
});

test("the dead come down to the floor, whichever way they faced", () => {
  for (const up of [0, 1]) {
    for (let k = 0; k < 8; k++) {
      const facing = (k / 4) * Math.PI;
      const fall = fallFrom(place(up), -1.6, facing, ledges, 0.3);
      if (!fall) throw new Error("nowhere to fall");
      const start = during(fall, 0);
      expect(start).toMatchObject({ x: 40, z: place(up).z, turned: 0 });
      expect(start.above).toBeCloseTo(up);
      const end = during(fall, 3);
      expect(end.above).toBe(0);
      // Between both ledges.
      expect(Math.abs(end.z - 48)).toBeLessThan(0.9 - LEDGE_DEEP_M + 0.05);
      expect(Math.abs(end.x - 40)).toBeLessThan(0.3);
      // With their legs along the trench more than across it.
      expect(Math.abs(Math.cos(facing + end.turned))).toBeLessThan(0.65);
      expect(Math.abs(end.turned)).toBeLessThanOrEqual(Math.PI);
    }
  }
});

test("they fall faster and faster, and not in a jump", () => {
  const fall = fallFrom(place(1), -1.6, 0, ledges, 0.7);
  if (!fall) throw new Error("nowhere to fall");
  let before = during(fall, 0);
  for (let age = 1 / 60; age < 1; age += 1 / 60) {
    const now = during(fall, age);
    expect(now.above).toBeLessThanOrEqual(before.above);
    expect(before.above - now.above).toBeLessThan(0.08);
    expect(Math.hypot(now.x - before.x, now.z - before.z)).toBeLessThan(0.05);
    before = now;
  }
});

test("on open ground there is nothing to fall from", () => {
  expect(fallFrom({ ...place(0), z: 70 }, 0, 0, ledges, 0.5)).toBeUndefined();
});
