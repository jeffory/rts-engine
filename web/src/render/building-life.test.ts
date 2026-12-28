import { expect, test } from "vitest";
import { type Goal, Life, type Plan } from "./building-life.ts";

/** A slab, a wall and a roof, and a tower that holds until the end. */
const plan: Plan = {
  parts: [{ starts: 0 }, { starts: 0.3 }, { starts: 0.6 }, { starts: 0.8, holds: 1, falls: 2 }],
  ...{ sprout_s: 1, apart_s: 0.1, ruin_s: 3.5 },
};
const goal = (change: Partial<Goal>): Goal => ({ grown: 1, health: 100, ruined: false, ...change });
const pass = (life: Life, to: Goal, seconds: number) => {
  for (let i = 0; i < seconds * 20; i++) life.advance(to, 0.05);
};
const shown = ({ stage }: Life) => ({ sprout: [...stage.sprout], down: [...stage.down] });

test("each part comes when its time has come, and goes again if the work is given up", () => {
  const life = new Life(plan, 1);
  pass(life, goal({ grown: 0.5 }), 6);
  expect(shown(life).sprout).toEqual([1, 1, 0, 0]);
  pass(life, goal({ grown: 1 }), 6);
  expect(shown(life).sprout).toEqual([1, 1, 1, 1]);
  pass(life, goal({ grown: 0.1 }), 8);
  expect(shown(life).sprout).toEqual([1, 0, 0, 0]);
});

test("a part takes a while to come into its place", () => {
  const life = new Life(plan, 1);
  life.settle(goal({ grown: 0.29 }));
  pass(life, goal({ grown: 0.31 }), 0.5);
  expect(shown(life).sprout[1]).toBeGreaterThan(0.2);
  expect(shown(life).sprout[1]).toBeLessThan(0.8);
});

test("one that comes into sight half built is half built already", () => {
  const life = new Life(plan, 1);
  life.settle(goal({ grown: 0.5 }));
  expect(shown(life).sprout).toEqual([1, 1, 0, 0]);
});

test("what holds does not come off before the end, and then takes its time", () => {
  const life = new Life(plan, 1);
  life.settle(goal({}));
  pass(life, goal({ health: 1 }), 5);
  expect(shown(life).down).toEqual([1, 1, 1, 0]);
  expect(life.still).toBe(false);
  pass(life, goal({ health: 0, ruined: true }), 0.9);
  expect(shown(life).down[3]).toBe(0);
  pass(life, goal({ health: 0, ruined: true }), 1.1);
  expect(shown(life).down[3]).toBeCloseTo(0.5, 1);
  expect(life.still).toBe(false);
  pass(life, goal({ health: 0, ruined: true }), 2);
  expect(shown(life).down).toEqual([1, 1, 1, 1]);
  expect(life.still).toBe(true);
});

test("what has come off is put back when it is repaired", () => {
  const life = new Life(plan, 1);
  life.settle(goal({ health: 1 }));
  expect(shown(life).down).toEqual([1, 1, 1, 0]);
  pass(life, goal({}), 0.05);
  expect(shown(life)).toEqual({ sprout: [0, 0, 0, 1], down: [0, 0, 0, 0] });
  pass(life, goal({}), 1.2);
  expect(shown(life).sprout).toEqual([1, 1, 1, 1]);
});
