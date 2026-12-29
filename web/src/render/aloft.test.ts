import { expect, test } from "vitest";
import { FLIES_M, flownOver, isAloft } from "./aloft.ts";

test("only what hovers is aloft", () => {
  expect(isAloft({ movement: "hover" })).toBe(true);
  expect(isAloft({ movement: "legs" })).toBe(false);
  expect(isAloft(undefined)).toBe(false);
});

test("the way over a crater is nearly level, and over a hill it never gets too low", () => {
  const over = (bridged: (x: number, z: number) => number) =>
    Array.from({ length: 81 }, (_, i) => i / 10 - 4).map((x) => ({
      x,
      high: flownOver({ bridged, heightAt: bridged }, x, 0),
      below: bridged(x, 0),
    }));
  const crater = over((x, z) => -Math.max(0, 1 - Math.hypot(x, z) / 2));
  expect(Math.min(...crater.map(({ below }) => below))).toBeCloseTo(-1);
  expect(Math.min(...crater.map(({ high }) => high))).toBeGreaterThan(-0.3);
  // Nothing that is driven over stands there, but a roof does.
  const roof = { bridged: () => 0, heightAt: () => 2.4 };
  expect(flownOver(roof, 0, 0) + FLIES_M).toBeGreaterThan(3.4);
  expect(flownOver({ ...roof, heightAt: () => 1 }, 0, 0)).toBe(0);
  for (const { high, below } of over((x) => 2 * Math.max(0, 1 - Math.abs(x) / 3))) {
    expect(high).toBeGreaterThanOrEqual(below);
  }
});
