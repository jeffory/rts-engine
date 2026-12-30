import { describe, expect, test } from "vitest";
import { type Body, bodyAt, boxBetween, unitsIn } from "./pick-units.ts";
import { Selection } from "./selection.ts";

describe("Selection", () => {
  test("shift-clicking adds, and removes what was already selected", () => {
    const selection = new Selection();
    selection.replace([3]);
    selection.toggle([1, 3]);
    expect(selection.units).toEqual([1, 3]);
    selection.toggle([3]);
    expect(selection.units).toEqual([1]);
  });

  test("whoever only watches selects nobody, in whatever way", () => {
    const selection = new Selection();
    selection.replace([3]);
    selection.save(1);
    selection.closed = true;
    expect(selection.units).toEqual([]);
    selection.replace([3]);
    selection.add([4]);
    selection.toggle([5]);
    expect(selection.recall(1)).toBe(false);
    expect(selection.size).toBe(0);
    selection.closed = false;
    selection.replace([3]);
    expect(selection.units).toEqual([3]);
  });

  test("groups come back as saved, whatever was selected since", () => {
    const selection = new Selection();
    selection.replace([4, 2]);
    selection.save(1);
    selection.replace([9]);
    expect(selection.recall(1)).toBe(true);
    expect(selection.units).toEqual([2, 4]);
    expect(selection.recall(7)).toBe(false);
    expect(selection.units).toEqual([2, 4]);
  });

  test("somebody is told which group was saved", () => {
    const selection = new Selection();
    const told: number[] = [];
    selection.saved = (group) => told.push(group);
    selection.replace([4]);
    selection.save(3);
    selection.recall(3);
    expect(told).toEqual([3]);
  });

  test("a unit knows all groups that it is in, as they were saved last", () => {
    const selection = new Selection();
    expect(selection.groupsOf(1)).toEqual([]);
    selection.replace([1, 2]);
    selection.save(4);
    selection.save(2);
    expect(selection.groupsOf(1)).toEqual([2, 4]);
    selection.replace([2, 3]);
    selection.save(4);
    expect([1, 2, 3].map((unit) => selection.groupsOf(unit))).toEqual([[2], [2, 4], [4]]);
    selection.keep(new Set([1, 2]));
    expect(selection.groupsOf(3)).toEqual([]);
    selection.reset();
    expect(selection.groupsOf(2)).toEqual([]);
  });

  test("dead units leave the selection and their groups", () => {
    const selection = new Selection();
    selection.replace([1, 2]);
    selection.save(1);
    selection.keep(new Set([2, 5]));
    expect(selection.units).toEqual([2]);
    selection.clear();
    selection.recall(1);
    expect(selection.units).toEqual([2]);
    selection.keep(new Set([5]));
    expect(selection.recall(1)).toBe(false);
  });

  test("one kind can be picked out until others are selected", () => {
    const selection = new Selection();
    selection.replace([1, 2, 3]);
    const { version } = selection;
    selection.pick(4);
    expect(selection.picked).toBe(4);
    expect(selection.version).toBeGreaterThan(version);
    selection.remove([1]);
    selection.keep(new Set([2]));
    expect(selection.picked).toBe(4);
    selection.replace([2]);
    expect(selection.picked).toBeUndefined();
  });

  test("the version changes only when the selection does", () => {
    const selection = new Selection();
    selection.replace([1]);
    const { version } = selection;
    selection.keep(new Set([1]));
    selection.save(2);
    expect(selection.version).toBe(version);
    selection.clear();
    expect(selection.version).toBeGreaterThan(version);
  });
});

describe("picking", () => {
  const body = (unit: number, x: number, y: number, radius = 5): Body => ({
    unit,
    x,
    y,
    radius,
    distance: 30,
    kind: 0,
    owner: 0,
  });

  test("a click takes the nearest body, and nothing if all are too far", () => {
    const bodies = [body(1, 100, 100), body(2, 118, 100)];
    expect(bodyAt(bodies, 107, 100)?.unit).toBe(1);
    expect(bodyAt(bodies, 111, 100)?.unit).toBe(2);
    expect(bodyAt(bodies, 100, 120)).toBeUndefined();
  });

  test("a soldier standing against a tank can still be clicked", () => {
    const bodies = [body(1, 100, 100, 50), body(2, 140, 100)];
    expect(bodyAt(bodies, 139, 101)?.unit).toBe(2);
    expect(bodyAt(bodies, 80, 100)?.unit).toBe(1);
  });

  test("whoever is behind a wall is not under the mouse", () => {
    const bodies = [{ ...body(1, 100, 100), distance: 40 }];
    expect(bodyAt(bodies, 100, 100, 45)?.unit).toBe(1);
    expect(bodyAt(bodies, 100, 100, 35)).toBeUndefined();
  });

  test("a box takes a whole squad if it touches one member, dragged either way", () => {
    const bodies = [body(1, 10, 10), body(1, 90, 90), body(2, 200, 200), body(1, 95, 90)];
    expect(unitsIn(bodies, boxBetween({ x: 100, y: 100 }, { x: 50, y: 50 }))).toEqual([1]);
  });
});
