import { describe, expect, test } from "vitest";
import { describeBattle, newcomers } from "./battle.ts";
import type { BattleStatus } from "./sim/battle.ts";

const KINDS = [{ name: "rifle_squad" }, { name: "heavy_vehicle" }];
const calm: BattleStatus = {
  outcome: undefined,
  overrun: 0,
  waves: 4,
  coming: 4,
  seconds: 75,
  units: [
    { kind: 0, count: 2 },
    { kind: 1, count: 1 },
  ],
};

describe("describeBattle", () => {
  test("counts down to each wave and says what it brings", () => {
    expect(describeBattle(calm, KINDS)).toEqual({
      title: "First wave in 1:15",
      detail: "2 rifle squads, 1 heavy vehicle",
    });
    const titles = [3, 2, 1].map(
      (coming) => describeBattle({ ...calm, coming, seconds: 9 }, KINDS).title,
    );
    expect(titles).toEqual(["Wave 2 of 4 in 0:09", "Wave 3 of 4 in 0:09", "Last wave in 0:09"]);
  });

  test("asks for the rest once everybody has arrived", () => {
    const { title, detail } = describeBattle({ ...calm, coming: 0, units: [] }, KINDS);
    expect(title).toBe("No more waves");
    expect(detail).toBe("Destroy everyone who is left");
  });
});

test("newcomers are our units that were not there before", () => {
  const units = [
    { unit: 1, owner: 0, kind: 0 },
    { unit: 1, owner: 0, kind: 0 },
    { unit: 7, owner: 1, kind: 0 },
    { unit: 8, owner: 0, kind: 1 },
    { unit: 9, owner: 0, kind: 0 },
    { unit: 9, owner: 0, kind: 0 },
  ];
  expect(newcomers(new Set([1]), units, 0)).toEqual([
    { kind: 1, count: 1 },
    { kind: 0, count: 1 },
  ]);
});
