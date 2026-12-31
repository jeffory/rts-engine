import { expect, test } from "vitest";
import { SOARS_M } from "../aloft.ts";
import type { Situation, Struck } from "../figures.ts";
import { Aircraft, type Flies, STILL_AFTER } from "./aircraft.ts";

const STEP = 1 / 60;
const HOW: Flies = { leans: { speed: 0.03, change: 0.03, most: 0.4 }, sways: 0.2 };
const STRUCK = {} as Struck;

/** Above level ground at the height of its own. */
const calm = (ground = 0) => ({ heading: 0, ground: () => ground }) as unknown as Situation;

function pass(craft: Aircraft, seconds: number, moved = 0): void {
  for (let t = 0; t < seconds; t += STEP) craft.advance(moved * STEP, calm(), STEP);
}

test("it stays up and never stands quite still", () => {
  const craft = new Aircraft(0, HOW);
  const seen: number[] = [];
  for (let i = 0; i < 20; i++) {
    pass(craft, 0.3);
    seen.push(craft.pose().up);
  }
  expect(Math.max(...seen) - Math.min(...seen)).toBeGreaterThan(0.1);
  for (const up of seen) expect(Math.abs(up - SOARS_M)).toBeLessThan(0.5);
  expect(craft.doing).toBe("hover");
  pass(craft, 1, 8);
  expect(craft.doing).toBe("fly");
  expect(craft.pose().pitch).toBeGreaterThan(0.1);
});

test("neighbours are not equally high", () => {
  const heights = [0, 1, 2, 3, 4].map((id) => new Aircraft(id, { ...HOW, sways: 0 }).flies);
  expect(new Set(heights).size).toBe(5);
});

test("only those who strike by hand come down for it, and go up again", () => {
  const [diver, shooter] = [new Aircraft(0, { ...HOW, dives: true }), new Aircraft(0, HOW)];
  for (const craft of [diver, shooter]) {
    craft.fire(0, STRUCK);
    pass(craft, 1);
  }
  expect(diver.pose().up).toBeLessThan(2);
  expect(diver.doing).toBe("dive");
  expect(shooter.pose().up).toBeGreaterThan(SOARS_M - 1);
  pass(diver, 5);
  expect(diver.pose().up).toBeGreaterThan(SOARS_M - 1);
});

test("one that was hit falls to the ground, faster and faster, and stays there", () => {
  for (const ground of [0, -3, 2]) {
    const craft = new Aircraft(1, HOW);
    pass(craft, 1);
    const from = craft.pose().up;
    const fallen = craft.die(calm(ground));
    const lands = craft.crash?.after ?? 0;
    expect(lands).toBeGreaterThan(1);
    expect(lands).toBeLessThan(STILL_AFTER);
    expect(fallen(0).up).toBeCloseTo(from);
    const [first, last] = [from - fallen(lands / 2).up, fallen(lands / 2).up - ground];
    expect(last).toBeGreaterThan(first * 2);
    expect(fallen(lands).up).toBeCloseTo(ground);
    expect(fallen(lands + 5)).toEqual(fallen(lands));
  }
});
