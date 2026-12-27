import { expect, test } from "vitest";
import { MatchNews } from "./news.ts";
import type { PointView } from "./stand.ts";

const quiet: PointView = {
  name: "Quarry",
  x: 30,
  z: 40,
  radius: 12,
  income: 40,
  owner: undefined,
  taker: undefined,
  share: 0,
  left: 10,
  foughtOver: false,
};
const shed = { id: 7, kind: 3, owner: 0, finished: true, health: 100, x: 5, z: 6 };
const kinds = (news: readonly { kind: string }[]) => news.map(({ kind }) => kind);

test("points that change hands are told once, and nothing at the first look", () => {
  const news = new MatchNews(0);
  expect(news.look(0, [{ ...quiet, owner: "ours" }], [])).toEqual([]);
  news.clear();
  news.look(0, [quiet], []);
  const [taken] = news.look(1, [{ ...quiet, owner: "ours" }], []);
  expect(taken).toMatchObject({ kind: "point-ours", x: 30, z: 40, place: "Quarry" });
  expect(news.look(2, [{ ...quiet, owner: "ours" }], [])).toEqual([]);
  const losing = { ...quiet, owner: "ours", taker: "theirs" } as const;
  expect(kinds(news.look(3, [losing], []))).toEqual(["point-losing"]);
  expect(news.look(4, [losing], [])).toEqual([]);
  expect(kinds(news.look(5, [{ ...quiet, owner: "theirs" }], []))).toEqual(["point-lost"]);
  // What they do among themselves is not for us.
  expect(news.look(6, [quiet], [])).toEqual([]);
});

test("an attack on a building of ours is told, and not again for a while", () => {
  const news = new MatchNews(0);
  const look = (now: number, health: number, more = {}) =>
    kinds(news.look(now, [], [{ ...shed, health, ...more }]));
  expect(look(0, 100)).toEqual([]);
  expect(look(1, 98)).toEqual(["raid"]);
  expect(look(2, 90)).toEqual([]);
  expect(look(50, 90)).toEqual([]);
  expect(look(51, 80)).toEqual(["raid"]);
  expect(look(100, 70, { owner: 1 })).toEqual([]);
});
