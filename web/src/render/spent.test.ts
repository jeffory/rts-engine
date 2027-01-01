import { expect, test } from "vitest";
import type { BattleEvent } from "../sim/snapshot.ts";
import { spentIn } from "./spent.ts";

const weapons = [{ spends_itself: false }, { spends_itself: true }];
const event = (type: "blast" | "death", weapon: number, x: number, entity = -1) =>
  ({ type, weapon, entity, x, z: 5, kind: 0, owner: 0, heading: 0 }) as unknown as BattleEvent;

test("whoever goes off leaves nobody behind, and whoever is shot does", () => {
  const events = [event("blast", 1, 10), event("death", 1, 10, 7), event("death", 1, 14, 8)];
  expect([...spentIn(events, weapons)]).toEqual([7]);
});

test("a shell that lands on somebody is not their own", () => {
  const events = [event("blast", 0, 10), event("death", 1, 10, 7)];
  expect(spentIn(events, weapons).size).toBe(0);
});

test("one blast is that of one of them", () => {
  const same = [event("blast", 1, 10), event("death", 1, 10, 7), event("death", 1, 10, 8)];
  expect([...spentIn(same, weapons)]).toEqual([7]);
});
