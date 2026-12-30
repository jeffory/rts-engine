import { expect, test } from "vitest";
import { MatchNews } from "./news.ts";
import type { PointView, Stand } from "./stand.ts";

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
  expect(taken).toMatchObject({ kind: "point-ours", x: 30, z: 40, place: "Quarry", income: 40 });
  expect(news.look(2, [{ ...quiet, owner: "ours" }], [])).toEqual([]);
  const losing = { ...quiet, owner: "ours", taker: "theirs" } as const;
  expect(kinds(news.look(3, [losing], []))).toEqual(["point-losing"]);
  expect(news.look(4, [losing], [])).toEqual([]);
  expect(kinds(news.look(5, [{ ...quiet, owner: "theirs" }], []))).toEqual(["point-lost"]);
  // What they do among themselves is not for us.
  expect(news.look(6, [quiet], [])).toEqual([]);
});

test("a side that gets better as a whole is told once for each level", () => {
  const news = new MatchNews(0);
  const learns = [
    { name: "Toughened", after_s: 10, hit_percent: 100, shrugs_off_percent: 10 },
    { name: "Hardened", after_s: 20, hit_percent: 100, shrugs_off_percent: 20 },
  ];
  const at = (level: number, levels: typeof learns | null = learns) => {
    const ours = { side: "swarm", base_cm: [500, 600], learns: levels };
    return news.lessons({ ours, ledger: { learned: { level, percent: 3 } } } as unknown as Stand);
  };
  expect(at(0)).toEqual([]);
  expect(at(1)).toMatchObject([
    { kind: "learned", x: 5, z: 6, place: "Swarm toughened", says: "Shrugs off 10% of hits" },
  ]);
  expect(at(1)).toEqual([]);
  expect(at(2)).toMatchObject([{ place: "Swarm hardened", says: "Shrugs off 20% of hits" }]);
  news.clear();
  expect(at(2)).toEqual([]);
  news.clear();
  at(0, null);
  expect(at(1, null)).toEqual([]);
});

test("a tunnel of the enemy is told once if it opens near a building of ours", () => {
  const news = new MatchNews(0);
  const mouth = { id: 9, kind: 5, owner: 1, finished: false, health: 10, x: 60, z: 6 };
  const tunnels = new Set([5]);
  const look = (...more: (typeof mouth)[]) => news.look(0, [], [shed, ...more], new Set(), tunnels);
  expect(look()).toEqual([]);
  // It is about whoever comes out of it, so it does not wait until it is finished.
  expect(look(mouth)).toMatchObject([{ kind: "tunnel", x: 60, z: 6, structure: 9 }]);
  expect(look({ ...mouth, finished: true })).toEqual([]);
  expect(look({ ...mouth, id: 10, x: 160 })).toEqual([]);
  expect(look({ ...mouth, id: 11, owner: 0 })).toEqual([]);
  expect(look({ ...mouth, id: 12, kind: 3 })).toEqual([]);
});

test("what has grown by itself is told, as nobody was there to say so", () => {
  const news = new MatchNews(0);
  const nest = { ...shed, kind: 5, finished: false, health: 90 };
  const look = (now: number, more = {}) => news.look(now, [], [{ ...nest, ...more }], new Set([5]));
  expect(look(0)).toEqual([]);
  expect(look(1, { finished: true, health: 100 })).toMatchObject([
    { kind: "grown", x: 5, z: 6, structure: 7, built: 5 },
  ]);
  expect(look(2, { finished: true, health: 100 })).toEqual([]);
  // Those of the enemy are not for us, and engineers report what they have built.
  news.clear();
  look(0, { owner: 1 });
  expect(look(1, { owner: 1, finished: true, health: 100 })).toEqual([]);
  news.look(3, [], [{ ...shed, finished: false }], new Set([5]));
  expect(news.look(4, [], [shed], new Set([5]))).toEqual([]);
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
