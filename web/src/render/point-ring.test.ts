import { expect, test } from "vitest";
import { ringOf } from "./point-ring.ts";

const quiet = { owner: undefined, taker: undefined, share: 0, foughtOver: false } as const;
const parts = (point: Parameters<typeof ringOf>[0], bright = true) =>
  ringOf(point, bright).map(({ whose, from, to, colour }) => [whose, from, to, colour]);

test("the pattern of a ring says whose it is, all the way round", () => {
  expect(parts(quiet)).toEqual([[undefined, 0, 1, "pale"]]);
  expect(parts({ ...quiet, owner: "ours" })).toEqual([["ours", 0, 1, "pale"]]);
  expect(parts({ ...quiet, owner: "theirs" })).toEqual([["theirs", 0, 1, "red"]]);
});

test("the pattern of whoever takes it goes clockwise round it, and the one before gets weaker", () => {
  const taking = { ...quiet, owner: "theirs", taker: "ours", share: 0.4 } as const;
  expect(parts(taking)).toEqual([
    ["ours", 0, 0.4, "amber"],
    ["theirs", 0.4, 1, "red"],
  ]);
  const [now, before] = ringOf(taking, true);
  expect(now?.light).toBeGreaterThan(before?.light ?? 1);
  expect(parts({ ...quiet, taker: "theirs", share: 0.4 })).toEqual([
    ["theirs", 0, 0.4, "red"],
    [undefined, 0.4, 1, "pale"],
  ]);
});

test("while two fight over it both have parts of it, and they blink in turns", () => {
  const fight = { ...quiet, owner: "ours", taker: "theirs", share: 0.4, foughtOver: true } as const;
  const [bright, dark] = [ringOf(fight, true), ringOf(fight, false)];
  expect(bright.map(({ whose }) => whose)).toEqual([
    ...["ours", "theirs", "ours", "theirs", "ours", "theirs"],
  ]);
  const lights = (ring: typeof bright, whose: string) =>
    new Set(ring.filter((part) => part.whose === whose).map(({ light }) => light));
  expect(lights(bright, "ours")).toEqual(lights(dark, "theirs"));
  expect(lights(bright, "ours")).not.toEqual(lights(bright, "theirs"));
  for (const [i, part] of bright.entries()) {
    expect(part.from).toBeGreaterThan(bright[i - 1]?.to ?? 0);
    expect(part.to).toBeLessThan(1);
  }
});
