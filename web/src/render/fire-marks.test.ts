import { expect, test } from "vitest";
import type { Firing, Verdict } from "../sim/firing.ts";
import { areasOf } from "./fire-marks.ts";

const firing = (x: number, spread: number, verdict: Verdict = "fires", queued = false): Firing => ({
  unit: 1,
  verdict,
  whom: undefined,
  queued,
  from: { x: 0, z: 0 },
  at: { x, z: 50 },
  spread,
  danger: spread + 4,
  walls: undefined,
});

test("those who fire at the same place share one mark, as large as any of them needs", () => {
  const areas = areasOf([firing(20, 2), firing(20.1, 2.5), firing(40, 1)]);
  expect(areas).toMatchObject([
    { x: 20, z: 50, spread: 2.5, danger: 6.5, mood: "fires" },
    { x: 40, spread: 1, mood: "fires" },
  ]);
});

test("while a place is aimed at, those who cannot fire there show only if nobody can", () => {
  const cannot = firing(50, 2, "blocked");
  expect(areasOf([firing(20, 2), cannot], true)).toHaveLength(1);
  expect(areasOf([cannot], true)).toHaveLength(1);
  expect(areasOf([firing(20, 2), cannot])).toHaveLength(2);
});

test("a mark shows whether shells land there now", () => {
  const moods = (...all: Firing[]) => areasOf(all).map(({ mood }) => mood);
  expect(moods(firing(20, 2, "short"))).toEqual(["fires"]);
  expect(moods(firing(20, 2, "own-side"))).toEqual(["held"]);
  for (const verdict of ["too-close", "too-far", "blocked"] as const) {
    expect(moods(firing(20, 2, verdict))).toEqual(["cannot"]);
  }
  expect(moods(firing(20, 2, "fires", true))).toEqual(["later"]);
  expect(areasOf([firing(20, 2, "fires", true)], true)).toMatchObject([{ mood: "aimed" }]);
  expect(areasOf([firing(20, 2, "own-side")], true)).toMatchObject([{ mood: "held" }]);
  // One who can is enough, but nobody of them fires into their own side.
  expect(moods(firing(20, 2, "too-far"), firing(20, 3))).toEqual(["fires"]);
  expect(moods(firing(20, 2, "own-side"), firing(20, 3))).toEqual(["held"]);
});
