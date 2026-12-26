import { describe, expect, test } from "vitest";
import type { BattleStatus } from "../sim/battle.ts";
import { describeWave, marksOn, spanOf } from "./time-scale.ts";

const KINDS = [{ name: "rifle_squad" }, { name: "heavy_vehicle" }];
const calm: BattleStatus = {
  outcome: undefined,
  overrun: 0,
  post: "ours",
  waves: 4,
  coming: 4,
  until: [75, 150, 210, 300],
  units: [
    { kind: 0, count: 2 },
    { kind: 1, count: 1 },
  ],
};
const later = (until: number[]) => ({ ...calm, coming: until.length, until });

describe("the next wave", () => {
  test("has a name, a time and what it brings", () => {
    expect(describeWave(calm, KINDS)).toEqual({
      name: "First wave of 4",
      time: "1:15",
      brings: ["2 rifle squads", "1 tank"],
      todo: "",
    });
    const names = [[9, 80, 140], [9, 70], [9]].map((until) => describeWave(later(until), KINDS));
    expect(names.map(({ name }) => name)).toEqual(["Wave 2 of 4", "Wave 3 of 4", "Last wave"]);
    expect(names.map(({ time }) => time)).toEqual(["0:09", "0:09", "0:09"]);
  });

  test("asks for the rest once everybody has arrived", () => {
    expect(describeWave({ ...later([]), units: [] }, KINDS)).toEqual({
      name: "No more waves",
      time: "",
      brings: [],
      todo: "Destroy everyone who is left",
    });
  });
});

describe("the scale", () => {
  test("is as many whole minutes long as the last wave is away", () => {
    expect([[75, 150, 210, 300], [301], [4, 5], []].map(spanOf)).toEqual([300, 360, 60, 60]);
  });

  test("has every wave where its time is, with its number", () => {
    expect(marksOn(calm, 300)).toEqual([
      { number: 1, percent: 25 },
      { number: 2, percent: 50 },
      { number: 3, percent: 70 },
      { number: 4, percent: 100 },
    ]);
    // They come closer while the scale stays as it is.
    expect(marksOn(later([15, 105]), 300)).toEqual([
      { number: 3, percent: 5 },
      { number: 4, percent: 35 },
    ]);
  });
});
