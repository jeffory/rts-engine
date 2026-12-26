import { beforeEach, describe, expect, test } from "vitest";
import { apart, Climb } from "./level-words.ts";

const unit = (id: number, level = 0, owner = 0) => ({
  unit: id,
  owner,
  learned: level > 0 ? { level, percent: 0 } : undefined,
});

describe("whose level has just gone up", () => {
  let climb: Climb;
  beforeEach(() => {
    climb = new Climb(0);
  });

  test("everybody once for each level", () => {
    expect(climb.look([unit(1), unit(2)])).toEqual([]);
    expect(climb.look([unit(1, 1), unit(2)])).toEqual([{ unit: 1, level: 1 }]);
    expect(climb.look([unit(1, 1), unit(2)])).toEqual([]);
    expect(climb.look([unit(1, 2), unit(2, 1)])).toEqual([
      { unit: 1, level: 2 },
      { unit: 2, level: 1 },
    ]);
  });

  test("not those who begin or arrive like that", () => {
    expect(climb.look([unit(1, 1)])).toEqual([]);
    expect(climb.look([unit(1, 1), unit(2, 2)])).toEqual([]);
  });

  test("not the enemy's", () => {
    climb.look([unit(1, 0, 1)]);
    expect(climb.look([unit(1, 1, 1)])).toEqual([]);
  });

  test("and in a new battle everything begins again", () => {
    climb.look([unit(1)]);
    climb.clear();
    expect(climb.look([unit(1, 1)])).toEqual([]);
  });
});

describe("words of units that stand close together", () => {
  const word = (x: number, y: number) => ({ x, y, width: 100, height: 20 });

  test("stay where they are if there is room", () => {
    expect(apart([word(0, 100), word(100, 100), word(0, 80)])).toEqual([100, 100, 80]);
  });

  test("move up until none covers another", () => {
    expect(apart([word(0, 100), word(60, 95)])).toEqual([100, 80]);
    expect(apart([word(0, 100), word(0, 81), word(10, 105)])).toEqual([100, 80, 60]);
  });

  test("do so also over one that has moved up itself", () => {
    expect(apart([word(0, 100), word(60, 100), word(120, 85)])).toEqual([100, 80, 60]);
  });
});
