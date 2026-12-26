import { describe, expect, test } from "vitest";
import type { Structure } from "./sim/structures.ts";
import { type Caller, structureUnder, visit } from "./structures.ts";

const BUNKER: Structure = {
  id: 4,
  owner: 0,
  kind: 0,
  x: 50,
  z: 50,
  heading: 0,
  floor: 0,
  health: 100,
  finished: true,
  garrison: undefined,
  inside: 0,
  obstacle: undefined,
};
const held = (more: Partial<Structure & { holder: number }> = {}) => {
  return { ...BUNKER, holder: undefined, ...more };
};
const rifles = (unit: number, distance: number): Caller => {
  return { unit, distance, builds: false, enters: true };
};
const engineers = (unit: number, distance: number): Caller => {
  return { ...rifles(unit, distance), builds: true };
};
const tank: Caller = { unit: 9, distance: 5, builds: false, enters: false };
const NOTHING = { attack: [], build: [], enter: [], move: [] };

describe("a click on a structure", () => {
  test("sends in the nearest squad that fits, and the others next to it", () => {
    const visitors = [rifles(1, 30), rifles(2, 10), tank];
    expect(visit(held(), visitors, 0)).toEqual({ ...NOTHING, enter: [2], move: [1, 9] });
  });

  test("engineers go on with one that is not finished", () => {
    const site = held({ finished: false, health: 30 });
    const visitors = [rifles(1, 5), engineers(2, 20)];
    expect(visit(site, visitors, 0)).toEqual({ ...NOTHING, build: [2], move: [1] });
  });

  test("engineers mend a damaged one while others go in", () => {
    const visitors = [engineers(2, 5), rifles(1, 20)];
    expect(visit(held({ health: 60 }), visitors, 0)).toEqual({
      ...NOTHING,
      build: [2],
      enter: [1],
    });
    expect(visit(held(), [engineers(2, 5)], 0)).toEqual({ ...NOTHING, enter: [2] });
  });

  test("those already inside stay there", () => {
    const mine = held({ garrison: 1, holder: 0, inside: 8 });
    expect(visit(mine, [rifles(1, 0), rifles(2, 9)], 0)).toEqual({ ...NOTHING, move: [2] });
  });

  test("everyone attacks one that the enemy holds", () => {
    const theirs = held({ garrison: 7, holder: 1, inside: 8, health: 50 });
    const visitors = [engineers(2, 5), rifles(1, 20)];
    expect(visit(theirs, visitors, 0)).toEqual({ ...NOTHING, attack: [2, 1] });
  });

  test("somebody else's building site is nothing to work on", () => {
    const site = held({ owner: 1, finished: false, health: 30 });
    expect(visit(site, [engineers(2, 5)], 0)).toEqual({ ...NOTHING, move: [2] });
  });
});

test("a structure is found by where its walls are, however it is turned", () => {
  const kind = { width_cm: 700, depth_cm: 500 };
  const at = (x: number, z: number, heading: number) =>
    structureUnder([held({ heading })], [kind], x, z)?.id;
  expect(at(53.4, 50, 0)).toBe(4);
  expect(at(50, 53.4, 0)).toBeUndefined();
  expect(at(53.4, 50, Math.PI / 2)).toBeUndefined();
  expect(at(50, 53.4, Math.PI / 2)).toBe(4);
});
