import { describe, expect, test } from "vitest";
import { Tremors } from "./tremors.ts";

const FRAME = 1 / 60;
/** The most that the picture moves within a second, as seen from a place. */
function most(tremors: Tremors, x = 0, z = 0): number {
  let far = 0;
  for (let i = 0; i < 60; i++) {
    tremors.advance(FRAME);
    far = Math.max(far, Math.abs(tremors.at(x, z)));
  }
  return far;
}

describe("a tremor", () => {
  test("is felt close by, less further away, and soon over", () => {
    const [near, far] = [new Tremors(), new Tremors()];
    for (const tremors of [near, far]) tremors.add(10, 0, 0);
    const [here, there] = [most(near, 10), most(far, 60)];
    expect(here).toBeGreaterThan(0.03);
    expect(here).toBeLessThan(0.15);
    expect(there).toBeLessThan(here / 5);
    expect(near.at(10, 0)).toBe(0);
  });

  test("is weaker if less shakes the ground", () => {
    const [hard, soft] = [new Tremors(), new Tremors()];
    hard.add(0, 0, 0);
    soft.add(0, 0, 0, 0.4);
    expect(most(soft)).toBeCloseTo(0.4 * most(hard), 5);
  });

  test("begins when the blow lands", () => {
    const tremors = new Tremors();
    tremors.add(0, 0, 0.1);
    for (let i = 0; i < 5; i++) tremors.advance(FRAME);
    expect(tremors.at(0, 0)).toBe(0);
    expect(most(tremors)).toBeGreaterThan(0.03);
  });

  test("does not add up without end, however many strike at once", () => {
    const tremors = new Tremors();
    for (let i = 0; i < 40; i++) tremors.add(0, 0, i * 0.01);
    expect(most(tremors)).toBeLessThan(0.2);
  });

  test("stands still while the battle does, and is forgotten for a new one", () => {
    const tremors = new Tremors();
    tremors.add(0, 0, 0);
    tremors.advance(0.05);
    const now = tremors.at(0, 0);
    tremors.advance(0);
    expect(tremors.at(0, 0)).toBe(now);
    tremors.clear();
    expect(tremors.at(0, 0)).toBe(0);
  });
});
