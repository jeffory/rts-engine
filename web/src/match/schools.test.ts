import { expect, test } from "vitest";
import type { Ledger } from "../sim/ledger.ts";
import type { Match } from "../sim/module.ts";
import { schoolsOf, yardOf } from "./schools.ts";
import type { Stand } from "./stand.ts";

const course = (unit: number, seconds: number, supplies = 50) => ({
  ...{ unit, supplies, seconds },
  count: 1,
  most: null,
  needs: [],
});
const [KEEP, YARD, SHED] = [4, 7, 9];
const match: Match = {
  sides: [
    {
      player: 0,
      side: "",
      about: "",
      computer: false,
      base_cm: [0, 0],
      main: KEEP,
      most_heads: 100,
      builds: [],
      trains: [
        { structure: YARD, units: [course(1, 20), course(2, 30)] },
        { structure: KEEP, units: [course(0, 10)] },
      ],
    },
  ],
  points: [],
  radius_cm: 1200,
  take_s: 10,
  most_queued: 5,
};
const school = (structure: number, queue: number[], done = 0) => ({
  ...{ structure, queue, done },
  rally: undefined,
});
const ledger = {
  schools: [school(31, [2, 1, 1], 6), school(32, [1], 15), school(33, [])],
} as unknown as Ledger;
const ours = match.sides[0] as Stand["ours"];
const stand: Stand = { match, ours, ledger, standing: new Map(), few: new Map() };
const one = (id: number, kind: number, more = {}) => ({
  ...{ id, kind, owner: 0, finished: true, health: 100 },
  ...more,
});

test("a building says how far it is with whoever is trained first, and for how long it is busy", () => {
  expect(yardOf(stand, one(31, YARD))).toMatchObject({ share: 0.2, left: 24, busy: 64 });
  expect(yardOf(stand, one(31, YARD)).queue).toEqual([2, 1, 1]);
  expect(yardOf(stand, one(32, YARD))).toMatchObject({ share: 0.75, left: 5, busy: 5 });
  const idle = { queue: [], share: 0, left: 0, busy: 0 };
  expect(yardOf(stand, one(33, YARD))).toMatchObject(idle);
  expect(yardOf(stand, one(99, YARD)), "never told to do anything").toMatchObject(idle);
});

test("of every kind that trains somebody it is known how many wait, with the main one first", () => {
  const all = [
    ...[one(31, YARD), one(5, SHED), one(8, KEEP), one(32, YARD), one(33, YARD)],
    one(40, YARD, { owner: 1 }),
  ];
  const kinds = schoolsOf(stand, all, 0, { structures: [] });
  expect(kinds.map(({ kind, waiting }) => [kind, waiting])).toEqual([
    [KEEP, 0],
    [YARD, 4],
  ]);
  expect(kinds[1]?.ids).toEqual([31, 32, 33]);
  expect(kinds[1]?.share, "of whoever is ready first").toBe(0.75);
  expect(schoolsOf(stand, [one(5, SHED)], 0, { structures: [] })).toEqual([]);
});

test("the others come as in the row of buildings to put up, whatever they cost", () => {
  const [HUT, trains] = [9, stand.ours.trains];
  const builds = [
    { structure: YARD, supplies: 160, needs: [] },
    { structure: HUT, supplies: 190, needs: [] },
  ];
  const more = [...trains, { structure: HUT, units: [course(3, 5)] }];
  const ours = { ...stand.ours, builds, trains: more };
  const all = [one(31, YARD), one(50, HUT), one(8, KEEP)];
  const structures = Array.from({ length: 10 }, (_, kind) => ({ name: `${kind}` }));
  structures[YARD] = { name: "drone_hangar" };
  structures[HUT] = { name: "barracks" };
  const kinds = schoolsOf({ ...stand, ours }, all, 0, { structures }).map(({ kind }) => kind);
  expect(kinds).toEqual([KEEP, HUT, YARD]);
});
