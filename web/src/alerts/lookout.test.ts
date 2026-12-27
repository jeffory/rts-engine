import { beforeEach, describe, expect, test } from "vitest";
import { Lookout, type Scene, type Watched } from "./lookout.ts";

const own = (unit: number, x: number, struck = false, kind = 0): Watched => ({
  unit,
  owner: 0,
  kind,
  x,
  z: 0,
  struck,
});
const learned = (unit: Watched, level: number): Watched => ({
  ...unit,
  learned: { level, percent: 0 },
});
const bunker = (health: number, holder?: number, finished = true) => ({
  id: 4,
  kind: 2,
  owner: 0,
  holder,
  finished,
  health,
  x: 100,
  z: 0,
});

let lookout: Lookout;
/** Everything to the left of this can be seen. */
let edge: number;
beforeEach(() => {
  lookout = new Lookout(0);
  edge = -1000;
});

function look(tick: number, scene: Partial<Scene>) {
  const all = {
    units: [],
    structures: [],
    taken: undefined,
    through: [],
    highest: 2,
    turns: new Set<number>(),
    ...scene,
  };
  return lookout.look(tick, all, (x) => x < edge);
}

describe("Lookout", () => {
  test("a fight is told once, for as long as it goes on", () => {
    expect(look(0, { units: [own(1, 0)] })).toEqual([]);
    expect(look(10, { units: [own(1, 0, true)] })).toMatchObject([
      { kind: "attack", x: 0, z: 0, units: [{ unit: 1, kind: 0 }], joins: false },
    ]);
    for (let tick = 20; tick < 2000; tick += 100) {
      expect(look(tick, { units: [own(1, tick / 10, tick % 200 === 20)] })).toEqual([]);
    }
    // They were left alone for a while.
    look(2100, { units: [own(1, 0)] });
    expect(look(2800, { units: [own(1, 0, true)] })).toMatchObject([{ kind: "attack" }]);
  });

  test("others nearby join it, and further away it is another one", () => {
    look(0, { units: [own(1, 0), own(2, 30), own(3, 90)] });
    look(10, { units: [own(1, 0, true), own(2, 30), own(3, 90)] });
    expect(look(20, { units: [own(1, 0, true), own(2, 30, true), own(3, 90)] })).toMatchObject([
      { kind: "attack", units: [{ unit: 2 }], joins: true },
    ]);
    expect(
      look(30, { units: [own(1, 0, true), own(2, 30, true), own(3, 90, true)] }),
    ).toMatchObject([{ kind: "attack", units: [{ unit: 3 }], joins: false }]);
  });

  test("a fight that began before our eyes is known", () => {
    edge = 50;
    look(0, { units: [own(1, 0), own(2, 30)] });
    expect(look(10, { units: [own(1, 0, true), own(2, 30)] })).toEqual([]);
    edge = -1000;
    expect(look(20, { units: [own(1, 0, true), own(2, 30, true)] })).toEqual([]);
  });

  test("whoever is gone is lost, unless we saw it or it was the enemy's", () => {
    const enemy = { ...own(9, 0), owner: 1 };
    look(0, { units: [own(1, 0), own(2, 20, false, 3), own(5, 900), enemy] });
    const news = look(10, { units: [own(5, 900)] });
    expect(news).toMatchObject([
      { kind: "lost", x: 10, units: [{ unit: 1 }, { unit: 2, kind: 3 }] },
    ]);
    edge = 1000;
    expect(look(20, { units: [] })).toEqual([]);
  });

  test("whoever has turned into a building is not lost", () => {
    const turns = new Set([5]);
    const site = (health: number) => ({ ...bunker(health, undefined, false), x: 21 });
    const units = [own(1, 20, false, 5), own(2, 200, false, 5)];
    look(0, { units, structures: [site(0)], turns });
    // It takes a moment until there is one percent of it.
    expect(look(1, { structures: [site(0)], turns })).toEqual([]);
    expect(look(6, { structures: [site(1)], turns })).toEqual([]);
    // The page hears of buildings a little later than of units.
    expect(look(41, { structures: [site(5)], turns })).toEqual([]);
    expect(look(42, { structures: [site(5)], turns })).toMatchObject([
      { kind: "lost", x: 200, units: [{ unit: 2 }] },
    ]);
    // One that dies beside a building that has begun to grow before is.
    look(50, { units: [own(3, 20, false, 5)], structures: [site(30)], turns });
    expect(look(51, { structures: [site(31)], turns })).toEqual([]);
    look(91, { structures: [site(40)], turns });
    expect(look(92, { structures: [site(40)], turns })).toMatchObject([
      { kind: "lost", units: [{ unit: 3 }] },
    ]);
    expect(look(93, { structures: [site(40)], turns })).toEqual([]);
  });

  test("losses in two places are two pieces of news", () => {
    look(0, { units: [own(1, 0), own(2, 200)] });
    expect(look(10, {})).toMatchObject([
      { kind: "lost", x: 0 },
      { kind: "lost", x: 200 },
    ]);
  });

  test("those who were not there before are help", () => {
    expect(look(0, { units: [own(1, 0)] })).toEqual([]);
    expect(look(10, { units: [own(1, 0), own(2, 300), own(3, 310, false, 2)] })).toMatchObject([
      { kind: "help", x: 305, units: [{ unit: 2 }, { unit: 3, kind: 2 }] },
    ]);
    expect(look(20, { units: [own(1, 0), own(2, 300), own(3, 310)] })).toEqual([]);
  });

  test("a bunker that is hit when half of it is gone is in danger, once", () => {
    look(0, { structures: [bunker(80, 0)] });
    expect(look(10, { structures: [bunker(55, 0)] })).toEqual([]);
    expect(look(20, { structures: [bunker(45, 0)] })).toMatchObject([
      { kind: "bunker", structure: 4, percent: 45, x: 100 },
    ]);
    expect(look(30, { structures: [bunker(20, 0)] })).toEqual([]);
    // It was mended, and it begins again.
    look(40, { structures: [bunker(100, 0)] });
    expect(look(50, { structures: [bunker(30, 0)] })).toMatchObject([{ kind: "bunker" }]);
    expect(look(60, { structures: [] })).toMatchObject([{ kind: "fallen", structure: 4 }]);
  });

  test("so is one that is hit after we looked away", () => {
    edge = 1000;
    look(0, { structures: [bunker(60)] });
    expect(look(10, { structures: [bunker(40)] })).toEqual([]);
    edge = -1000;
    expect(look(20, { structures: [bunker(40)] })).toEqual([]);
    expect(look(30, { structures: [bunker(35)] })).toMatchObject([{ kind: "bunker" }]);
  });

  test("damaged ones that are mended, unfinished ones and the enemy's are in no danger", () => {
    look(0, { structures: [bunker(30, 0)] });
    expect(look(10, { structures: [bunker(35, 0)] })).toEqual([]);
    lookout.clear();
    look(0, { structures: [bunker(60, 1)] });
    expect(look(10, { structures: [bunker(20, 1)] })).toEqual([]);
    expect(look(20, { structures: [] })).toEqual([]);
    lookout.clear();
    look(0, { structures: [bunker(30, undefined, false)] });
    expect(look(10, { structures: [] })).toEqual([]);
  });

  test("the post is told once for each time that it is taken", () => {
    const taken = { x: 7, z: 8 };
    edge = 100;
    expect(look(0, { taken })).toEqual([]);
    edge = -1000;
    expect(look(10, { taken })).toMatchObject([{ kind: "post", x: 7, z: 8 }]);
    expect(look(20, { taken })).toEqual([]);
    look(30, {});
    // They only stepped back for a moment.
    expect(look(40, { taken })).toEqual([]);
    look(50, {});
    look(900, {});
    expect(look(910, { taken })).toMatchObject([{ kind: "post" }]);
  });

  test("finished work is told where the engineers are", () => {
    const units = [own(1, 0), own(2, 10), own(3, 300)];
    look(0, { units });
    expect(look(10, { units, through: [1, 2, 3] })).toMatchObject([
      { kind: "work", x: 5, units: [{ unit: 1 }, { unit: 2 }] },
      { kind: "work", x: 300, units: [{ unit: 3 }] },
    ]);
  });

  test("a unit that has learned everything is told, unless somebody looks", () => {
    const [first, near, far] = [own(1, 0), own(2, 10), own(3, 300)];
    look(0, { units: [learned(first, 1), near, far] });
    expect(look(10, { units: [learned(first, 1), learned(near, 1), far] })).toEqual([]);
    expect(
      look(20, { units: [learned(first, 2), learned(near, 2), learned(far, 1)] }),
    ).toMatchObject([{ kind: "better", x: 5, units: [{ unit: 1 }, { unit: 2 }], joins: false }]);
    edge = 1000;
    expect(look(30, { units: [first, near, far].map((unit) => learned(unit, 2)) })).toEqual([]);
    edge = -1000;
    expect(look(40, { units: [first, near, far].map((unit) => learned(unit, 2)) })).toEqual([]);
  });

  test("whoever arrives like that is only help", () => {
    look(0, { units: [own(1, 0)] });
    const units = [own(1, 0), learned(own(2, 300), 2)];
    expect(look(10, { units })).toMatchObject([{ kind: "help" }]);
  });

  test("nothing is told of it in a battle where nobody can learn", () => {
    look(0, { units: [own(1, 0)], highest: 0 });
    expect(look(10, { units: [own(1, 0)], highest: 0 })).toEqual([]);
  });

  test("a new battle has no past", () => {
    look(0, { units: [own(1, 0)], structures: [bunker(80)] });
    lookout.clear();
    expect(look(0, { units: [own(2, 0)] })).toEqual([]);
  });
});
