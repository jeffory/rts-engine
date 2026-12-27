import { expect, test } from "vitest";
import { shareOut, type Waiting } from "./share-out.ts";

const place = (id: number, more: Partial<Waiting> = {}): Waiting => ({
  ...{ id, count: 0, seconds: 0, used: 0 },
  ...more,
});

test("the next one begins where it is their turn soonest", () => {
  const all = [place(1, { count: 1, seconds: 8 }), place(2, { count: 1, seconds: 3 })];
  expect(shareOut(all, 1, 9, 5)).toEqual([2]);
  expect(shareOut([...all, place(3)], 1, 9, 5)).toEqual([3]);
  expect(shareOut([], 1, 9, 5)).toEqual([]);
});

test("several are shared out, and nobody goes where the queue is full", () => {
  expect(shareOut([place(1), place(2), place(3)], 5, 9, 5)).toEqual([1, 2, 3, 1, 2]);
  const full = place(1, { count: 5, seconds: 1 });
  expect(shareOut([full, place(2, { count: 3, seconds: 27 })], 5, 9, 5)).toEqual([2, 2]);
});

test("of those that are equal, the one that was asked longest ago is next", () => {
  // The page hears of a new queue only a moment later, and a hand may be faster.
  const all = [place(1, { used: 4 }), place(2, { used: 2 }), place(3, { used: 3 })];
  expect(shareOut(all, 1, 9, 5)).toEqual([2]);
});
