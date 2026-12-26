import { beforeEach, describe, expect, test } from "vitest";
import { type Body, EnemyPick } from "./pick-units.ts";

const body = (unit: number, x: number, more: Partial<Body> = {}): Body => ({
  ...{ unit, kind: 0, owner: 1, x, y: 100, radius: 12, distance: 50 },
  ...more,
});
const mouse = { x: 100, y: 100 };

let pick: EnemyPick;
beforeEach(() => {
  pick = new EnemyPick(0);
});

describe("the enemy below the mouse", () => {
  test("is the nearest one, and never one of ours", () => {
    const bodies = [body(1, 100, { owner: 0 }), body(8, 109), body(9, 94)];
    expect(pick.at(bodies, mouse)).toBe(9);
    const beside = [body(1, 100, { owner: 0 }), body(9, 113)];
    expect(new EnemyPick(0).at(beside, mouse)).toBeUndefined();
  });

  test("is not one behind a wall", () => {
    expect(pick.at([body(9, 100)], mouse, 40)).toBeUndefined();
    expect(pick.at([body(9, 100)], mouse, 60)).toBe(9);
  });

  test("stays the same while his soldiers walk by under a mouse that rests", () => {
    expect(pick.at([body(9, 100)], mouse)).toBe(9);
    // The gap between two of them, and then another squad that comes along.
    expect(pick.at([body(9, 80), body(9, 122)], mouse)).toBe(9);
    expect(pick.at([body(9, 91), body(8, 101)], mouse), "both are hit").toBe(9);
    expect(pick.at([body(9, 80), body(8, 101)], mouse), "only the other is").toBe(8);
  });

  test("is let go once he has left", () => {
    pick.at([body(9, 100)], mouse);
    expect(pick.at([body(9, 131)], mouse)).toBeUndefined();
    expect(pick.at([body(9, 120)], mouse), "and has to be hit again").toBeUndefined();
  });

  test("is let go as soon as the mouse goes elsewhere", () => {
    pick.at([body(9, 100)], mouse);
    expect(pick.at([body(9, 100)], { x: 115, y: 100 })).toBeUndefined();
  });

  test("does not come out from behind a wall", () => {
    pick.at([body(9, 100)], mouse);
    expect(pick.at([body(9, 110)], mouse, 40)).toBeUndefined();
  });
});
