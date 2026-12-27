import { describe, expect, test } from "vitest";
import { Order } from "./sim/snapshot.ts";
import { type Worker, Works } from "./works.ts";

const plan = (id: number, x = 0) => ({ id, sections: [{ x, z: 5 }] });
const bunker = (id: number, finished: boolean, owner = 0, health = finished ? 100 : 40) => ({
  id,
  finished,
  owner,
  health,
  x: 10 * id,
  z: 5,
});
const worker = (order: Order, idle = false, x = 0): Worker => ({ unit: 1, x, z: 0, order, idle });

describe("Works", () => {
  test("a trench that is gone is dug, unless it was given up", () => {
    const works = new Works(0);
    expect(works.trenches([plan(1, 7), plan(2)])).toEqual([]);
    expect(works.trenches([plan(2)])).toEqual([{ x: 7, z: 5 }]);
    works.ordered({ abandon_trench: { trench: 2 } });
    expect(works.trenches([])).toEqual([]);
  });

  test("a bunker of ours is finished once", () => {
    const works = new Works(0);
    expect(works.structures([bunker(1, false), bunker(2, true), bunker(3, false, 1)])).toEqual([]);
    const all = [bunker(1, true), bunker(2, true), bunker(3, true, 1)];
    expect(works.structures(all)).toEqual([{ x: 10, z: 5 }]);
    expect(works.structures(all)).toEqual([]);
  });

  test("those who only lay a low wall are through as well", () => {
    const works = new Works(0);
    works.trenches([plan(1)]);
    expect(works.through([worker(Order.LayWall)], 10)).toEqual([]);
    works.trenches([]);
    expect(works.through([worker(Order.None, true)], 20)).toEqual([1]);
  });

  test("so is one that was damaged", () => {
    const works = new Works(0);
    works.structures([bunker(1, true, 0, 60)]);
    expect(works.structures([bunker(1, true, 0, 99)])).toEqual([]);
    expect(works.structures([bunker(1, true)])).toEqual([{ x: 10, z: 5 }]);
  });

  test("so is a vehicle that was damaged, for those who were at work on it", () => {
    const works = new Works(0);
    const see = (health: number, owner = 0, kind = 2) =>
      works.vehicles([{ unit: 5, owner, kind, health: [health], x: 2, z: 5 }], (k) => k === 2);
    expect(see(100)).toEqual([]);
    expect(see(40)).toEqual([]);
    expect(works.through([worker(Order.Mend)], 10)).toEqual([]);
    expect(see(99)).toEqual([]);
    expect(see(100)).toEqual([{ x: 2, z: 5 }]);
    expect(see(100)).toEqual([]);
    expect(works.through([worker(Order.None, true)], 20)).toEqual([1]);
    // Those of others are their own business, and soldiers are not repaired.
    for (const [owner, kind] of [
      [1, 2],
      [0, 1],
    ] as const) {
      see(40, owner, kind);
      expect(see(100, owner, kind)).toEqual([]);
    }
    see(40);
    works.clear();
    expect(see(100)).toEqual([]);
  });

  test("a new battle finishes nothing", () => {
    const works = new Works(0);
    works.trenches([plan(1)]);
    works.structures([bunker(1, false)]);
    works.clear();
    expect(works.trenches([])).toEqual([]);
    expect(works.structures([bunker(1, true)])).toEqual([]);
  });

  test("engineers are through when there is nothing left for them", () => {
    const works = new Works(0);
    works.structures([bunker(1, false)]);
    expect(works.through([worker(Order.Build)], 10)).toEqual([]);
    works.structures([bunker(1, true)]);
    // They have gone on to a trench and to a low wall by themselves.
    expect(works.through([worker(Order.Dig)], 20)).toEqual([]);
    expect(works.through([worker(Order.LayWall)], 25)).toEqual([]);
    expect(works.through([worker(Order.None)], 30)).toEqual([]);
    expect(works.through([worker(Order.None, true)], 70)).toEqual([1]);
    expect(works.through([worker(Order.None, true)], 80)).toEqual([]);
  });

  test("they are also if the page hears of the work only afterwards", () => {
    const works = new Works(0);
    works.structures([bunker(1, false)]);
    works.through([worker(Order.Build)], 10);
    expect(works.through([worker(Order.None, true)], 500)).toEqual([]);
    works.structures([bunker(1, true)]);
    expect(works.through([worker(Order.None, true)], 500)).toEqual([1]);
  });

  test("whoever was called away, or has finished nothing, reports nothing", () => {
    const works = new Works(0);
    works.structures([bunker(1, false), bunker(20, false)]);
    works.through([worker(Order.Build)], 10);
    works.structures([bunker(1, true), bunker(20, false)]);
    works.ordered({ stop: { units: [1] } });
    expect(works.through([worker(Order.None, true)], 60)).toEqual([]);

    works.through([worker(Order.Build)], 100);
    expect(works.through([worker(Order.None, true)], 200)).toEqual([]);
    expect(works.through([worker(Order.None, true)], 260)).toEqual([]);
    // Somebody else finishes something, much later or far away.
    works.structures([bunker(1, true), bunker(20, true)]);
    expect(works.through([worker(Order.None, true)], 300)).toEqual([]);
  });

  test("an order for afterwards calls nobody away", () => {
    const works = new Works(0);
    works.structures([bunker(1, false)]);
    works.through([worker(Order.Build)], 10);
    works.ordered({ move: { units: [1], to_cm: [0, 0], queue: true } });
    works.structures([bunker(1, true)]);
    expect(works.through([worker(Order.None, true)], 60)).toEqual([1]);
  });
});
