import { describe, expect, test } from "vitest";
import type { Ledger } from "../sim/ledger.ts";
import type { Match } from "../sim/module.ts";
import {
  armyIsFull,
  coursesOf,
  describePoint,
  happensAt,
  headsOf,
  lacks,
  leftToTrain,
  needsOf,
  pointsOf,
  priceOf,
  type Stand,
  schoolOf,
  secondsUntil,
  shortOf,
  standOf,
  tasksOf,
  toldTogether,
  waitFor,
  whereTo,
  whyNoTraining,
} from "./stand.ts";

const rifles = { unit: 0, supplies: 50, seconds: 20, count: 1, most: null, needs: [] };
const match: Match = {
  sides: [
    {
      player: 0,
      side: "regulars",
      about: "",
      computer: false,
      base_cm: [100, 900],
      main: 4,
      most_heads: 100,
      builds: [{ structure: 7, supplies: 120, needs: [{ structure: 4, count: 1 }] }],
      trains: [{ structure: 7, units: [rifles] }],
    },
  ],
  points: [
    { name: "Quarry", at_cm: [1200, 3400], income: 40 },
    { name: "Pumps", at_cm: [5000, 600], income: 60 },
  ],
  radius_cm: 1200,
  take_s: 10,
  most_queued: 5,
};
const ledger: Ledger = {
  supplies: 80,
  spent: 300,
  income: 120,
  heads: 60,
  coming: 8,
  mostHeads: 100,
  outcome: undefined,
  learned: { level: 0, percent: 0 },
  points: [
    { owner: 1, taker: 0, held: 4.5, foughtOver: false },
    { owner: undefined, taker: undefined, held: 0, foughtOver: true },
  ],
  schools: [{ structure: 31, queue: [0], done: 5, rally: undefined }],
};
const standing = new Map([[7, 2]]);
const stand: Stand = {
  match,
  ours: match.sides[0] as Stand["ours"],
  ledger,
  standing,
  few: new Map(),
};

test("a building is busy while somebody is trained there", () => {
  const all = [
    { id: 31, kind: 7 },
    { id: 32, kind: 7 },
  ];
  expect([...tasksOf(stand, all)]).toEqual([[31, { busy: true, left: 15, broken: false }]]);
  const idle = { ...ledger, schools: [{ structure: 31, queue: [], done: 0, rally: undefined }] };
  expect(tasksOf({ ...stand, ledger: idle }, all).size).toBe(0);
  // It has just been destroyed.
  expect(tasksOf(stand, []).size).toBe(0);
});

test("only a match that somebody plays has something to show", () => {
  const all = [7, 7].map((kind) => ({ kind, owner: 0, finished: true }));
  expect(standOf({ skirmish: null }, { ledger }, 0, all)).toBeUndefined();
  expect(standOf({ skirmish: match }, {}, 0, all)).toBeUndefined();
  expect(standOf({ skirmish: match }, { ledger }, 3, all)).toBeUndefined();
  expect(standOf({ skirmish: match }, { ledger }, 0, all)).toEqual(stand);
});

describe("what needs something else first", () => {
  const structures = ["bunker", "nest", "barracks", "motor_pool"].map((name) => ({ name }));
  const [nest, barracks, pool] = [1, 2, 3];
  const all = (...some: [kind: number, owner: number, finished: boolean][]) =>
    standOf(
      { skirmish: match },
      { ledger },
      0,
      some.map(([kind, owner, finished]) => ({ kind, owner, finished })),
    ) as Stand;
  const needs = (structure: number, count = 1) => ({ structure, count });

  test("says what is missing, and nothing once it stands", () => {
    const one = [needs(barracks)];
    expect(lacks(all(), one, structures)).toBe("Needs barracks");
    expect(lacks(all(), [needs(pool)], structures)).toBe("Needs a motor pool");
    expect(lacks(all([barracks, 0, true]), one, structures)).toBe("");
    expect(lacks(all(), [], structures)).toBe("");
    expect(lacks(all([pool, 0, true]), [...one, needs(pool)], structures)).toBe("Needs barracks");
    expect(lacks(all(), [...one, needs(nest, 2)], structures)).toBe("Needs barracks and 2 nests");
  });

  test("goes by what is finished, and is our own", () => {
    const two = [needs(nest, 2)];
    const mine = [nest, 0, true] as const;
    expect(lacks(all([...mine]), two, structures)).toBe("Needs 2 nests");
    expect(lacks(all([...mine], [nest, 0, false]), two, structures)).toBe("Needs 2 nests");
    expect(lacks(all([...mine], [nest, 1, true]), two, structures)).toBe("Needs 2 nests");
    expect(lacks(all([...mine], [...mine]), two, structures)).toBe("");
  });

  test("keeps somebody from being trained, before anything else does", () => {
    const course = { ...rifles, supplies: 1000, needs: [needs(nest, 2)] };
    expect(whyNoTraining(all([nest, 0, true]), course, 8, 5)).toBe("needs");
    expect(whyNoTraining(all([nest, 0, true], [nest, 0, true]), course, 8, 0)).toBe("price");
  });

  test("is what the data says of a building", () => {
    expect(needsOf(stand, 7)).toEqual([needs(4)]);
    expect(needsOf(stand, 4)).toEqual([]);
  });
});

describe("points", () => {
  const [quarry, pumps] = pointsOf(stand, 0);

  test("are where the data says, and as the simulation has them", () => {
    expect(quarry).toMatchObject({ name: "Quarry", x: 12, z: 34, radius: 12, income: 40 });
    expect(quarry).toMatchObject({ owner: "theirs", taker: "ours", share: 0.45, left: 6 });
    expect(pumps).toMatchObject({ owner: undefined, taker: undefined, foughtOver: true });
  });

  test("say what happens to them", () => {
    if (!quarry || !pumps) throw new Error("there are two");
    expect(describePoint(quarry)).toBe("Ours in 6 s");
    expect(describePoint({ ...quarry, taker: "theirs" })).toBe("Theirs in 6 s");
    expect(describePoint({ ...quarry, taker: undefined })).toBe("Theirs, +40 a minute");
    expect(describePoint({ ...quarry, taker: undefined, owner: "ours" })).toBe(
      "Ours, +40 a minute",
    );
    expect(describePoint(pumps)).toBe("Fought over");
    // Whoever only watches has no side, so it says the names of both.
    const called = { ours: "Regulars", theirs: "Swarm" };
    expect(describePoint(quarry, called)).toBe("Regulars in 6 s");
    expect(describePoint({ ...quarry, taker: undefined }, called)).toBe("Swarm, +40 a minute");
    expect(describePoint({ ...pumps, foughtOver: false })).toBe("Nobody’s, +60 a minute");
    const quiet = { ...pumps, foughtOver: false };
    expect([quarry, pumps, quiet].map((point) => happensAt(point))).toEqual([
      "Ours in 6 s",
      "Fought over",
      "",
    ]);
  });
});

describe("prices", () => {
  test("say how long it takes until there is enough", () => {
    expect(secondsUntil(80, ledger)).toBe(0);
    expect(secondsUntil(95, ledger)).toBe(8);
    expect(waitFor(80, ledger)).toBe("");
    expect(waitFor(210, ledger)).toBe("in 1:05");
    expect(waitFor(210, { ...ledger, income: 0 })).toBe("too expensive");
  });

  test("say how much is missing to whoever wants something all the same", () => {
    expect(shortOf(215, ledger)).toBe("135 short, in 1:08");
    expect(shortOf(1500, ledger)).toBe("1,420 short, in 11:50");
    expect(shortOf(215, { ...ledger, income: 0 })).toBe("135 short");
    expect(shortOf(80, ledger)).toBe("");
  });

  test("are those of our own side", () => {
    expect(priceOf(stand, 7)).toBe(120);
    expect(priceOf(stand, 8)).toBeUndefined();
    expect(coursesOf(stand, 7)).toEqual([rifles]);
    expect(coursesOf(stand, 4)).toEqual([]);
    // Its panel is only set up again, picture and all, if this is another list.
    expect(coursesOf(stand, 4)).toBe(coursesOf(stand, 4));
    expect(schoolOf(stand, 31)?.done).toBe(5);
    expect(schoolOf(stand, 32)).toBeUndefined();
  });
});

test("the army is full once nobody fits in any more", () => {
  const kinds = [{ members: 8, companion: null }];
  expect(headsOf(kinds[0])).toBe(8);
  expect(headsOf({ members: 2, companion: 5 }), "a drone counts as well").toBe(3);
  const full = (heads: number, count = 1) => {
    const units = [{ ...rifles, count }];
    const ours = { ...stand.ours, trains: [{ structure: 7, units }] };
    return armyIsFull({ ...stand, ours, ledger: { ...ledger, heads } }, kinds);
  };
  expect(full(84), "with the 8 that are coming").toBe(false);
  expect(full(85)).toBe(true);
  expect(full(77, 2)).toBe(true);
  expect(armyIsFull({ ...stand, ours: { ...stand.ours, trains: [] } }, kinds)).toBe(false);
  const over = { ...ledger, heads: 100, coming: 0 };
  expect(armyIsFull({ ...stand, ours: { ...stand.ours, trains: [] }, ledger: over }, [])).toBe(
    true,
  );
});

describe("what there is only one of at a time", () => {
  const giant = { ...rifles, unit: 9, most: 1 };
  const ours = { ...stand.ours, trains: [{ structure: 7, units: [rifles, giant] }] };
  /** Everybody in the battle, as the kind, the owner and the unit of each. */
  const among = (...all: [kind: number, owner: number, unit: number][]) =>
    standOf({ skirmish: { ...match, sides: [ours] } }, { ledger }, 0, [], {
      count: all.length,
      unitIds: Int32Array.from(all, ([, , unit]) => unit),
      kindOf: (i) => all[i]?.[0] ?? -1,
      ownerOf: (i) => all[i]?.[1] ?? -1,
    }) as Stand;

  test("is not trained while we have it", () => {
    expect(whyNoTraining(among(), giant, 1, 0)).toBeUndefined();
    expect(whyNoTraining(among([9, 0, 4]), giant, 1, 0)).toBe("most");
    expect(whyNoTraining(among([9, 0, 4]), rifles, 1, 0)).toBeUndefined();
    expect(whyNoTraining(among([9, 1, 4], [0, 0, 5]), giant, 1, 0)).toBeUndefined();
  });

  test("counts units and not heads, and those that wait anywhere", () => {
    const two = { ...giant, most: 2 };
    expect(whyNoTraining(among([9, 0, 4], [9, 0, 4], [9, 0, 4]), two, 1, 0)).toBeUndefined();
    expect(whyNoTraining(among([9, 0, 4], [9, 0, 5]), two, 1, 0)).toBe("most");
    const schools = [{ structure: 3, queue: [9], done: 0, rally: undefined }];
    const waits = { ...among(), ledger: { ...ledger, schools } };
    expect(whyNoTraining(waits, giant, 1, 0)).toBe("most");
    // So many more can be asked for at once.
    expect(leftToTrain(waits, { ...giant, most: 4 })).toBe(3);
    expect(leftToTrain(waits, { ...giant, most: 4, count: 2 })).toBe(1);
    expect(leftToTrain(waits, giant)).toBe(0);
    expect(leftToTrain(waits, rifles)).toBe(Number.POSITIVE_INFINITY);
  });
});

test("nobody is trained without supplies, a place in the queue, or room for more people", () => {
  expect(whyNoTraining(stand, rifles, 8, 1)).toBeUndefined();
  expect(whyNoTraining(stand, { ...rifles, supplies: 90 }, 8, 1)).toBe("price");
  expect(whyNoTraining(stand, rifles, 8, 5)).toBe("queue");
  expect(whyNoTraining(stand, rifles, 33, 1)).toBe("army");
  expect(whyNoTraining(stand, { ...rifles, count: 5 }, 8, 1)).toBe("army");
});

test("new units go to a point by its name, or else to the mark", () => {
  expect(whereTo(stand, { x: 15, z: 40 })).toBe("the Quarry");
  expect(whereTo(stand, { x: 30, z: 40 })).toBe("the mark");
});

test("what is spent in one go is told as one sum, and what comes back on its own", () => {
  expect(toldTogether(0, -40)).toBe(-40);
  expect(toldTogether(-40, -100)).toBe(-140);
  expect(toldTogether(-140, 100)).toBe(100);
});
