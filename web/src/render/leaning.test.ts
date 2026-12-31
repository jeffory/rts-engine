import { expect, test } from "vitest";
import { Leaning } from "./leaning.ts";

const HOW = { speed: 0.03, change: 0.05, most: 0.4 };
const NORTH = 0;

/** Moves north at so many metres per second, for so long. */
function fly(leaning: Leaning, metres: number, seconds: number): void {
  const step = 1 / 60;
  for (let t = 0; t < seconds; t += step) leaning.follow({ x: 0, z: -metres * step }, step);
}

test("it leans ahead while it flies, most of all as it speeds up", () => {
  const leaning = new Leaning(HOW);
  fly(leaning, 6, 0.3);
  const first = leaning.seenFrom(NORTH).pitch;
  fly(leaning, 6, 4);
  const later = leaning.seenFrom(NORTH).pitch;
  expect(later).toBeCloseTo(6 * HOW.speed, 2);
  expect(first).toBeGreaterThan(later);
  expect(leaning.seenFrom(NORTH).roll).toBeCloseTo(0);
  expect(leaning.going(NORTH).ahead).toBeCloseTo(6, 1);
});

test("it leans back as it slows down, and is level in the end", () => {
  const leaning = new Leaning(HOW);
  fly(leaning, 6, 4);
  fly(leaning, 0, 0.4);
  expect(leaning.seenFrom(NORTH).pitch).toBeLessThan(0);
  fly(leaning, 0, 4);
  expect(leaning.seenFrom(NORTH).pitch).toBeCloseTo(0, 3);
});

test("whoever looks to the side sees it as a roll", () => {
  const leaning = new Leaning(HOW);
  fly(leaning, 6, 4);
  // North is on the left of whoever looks east.
  const { pitch, roll } = leaning.seenFrom(Math.PI / 2);
  expect(pitch).toBeCloseTo(0);
  expect(roll).toBeCloseTo(-6 * HOW.speed, 2);
});

test("it never leans further than it may", () => {
  const leaning = new Leaning(HOW);
  fly(leaning, 200, 3);
  expect(leaning.seenFrom(NORTH).pitch).toBeLessThanOrEqual(HOW.most + 1e-6);
});
