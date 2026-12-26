import { expect, test } from "vitest";
import { newcomers } from "./battle.ts";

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
