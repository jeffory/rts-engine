import { expect, test } from "vitest";
import type { MatchReport } from "./report.ts";
import { deedsOfBoth, describeWatchedEnd, figuresOfBoth } from "./watched.ts";

const side = {
  ...{ side: "", spent: 0, supplies: 0, lost: 0, killed: 0, points: [] },
  ...{ best: null, least_percent: 100, least_at: 0 },
};
const [FIRST, SECOND] = [0, 1];
const report: MatchReport = {
  over: true,
  winner: SECOND,
  every_s: 10,
  taken: [],
  sides: [
    { ...side, side: "regulars", player: FIRST, spent: 6400, lost: 95 },
    { ...side, side: "swarm", player: SECOND, spent: 7200, lost: 1310 },
  ],
};
const names = {
  ours: "command_post",
  theirs: "hive",
  points: ["Fuel dump", "The crossing", "Old pumps"],
};

test("whoever only watched reads which side has won, and what has fallen", () => {
  expect(describeWatchedEnd(report, FIRST, names)).toEqual([
    "The Swarm won",
    "The command post of the Regulars has fallen.",
  ]);
  expect(describeWatchedEnd({ ...report, winner: FIRST }, FIRST, names)).toEqual([
    "The Regulars won",
    "The hive of the Swarm has fallen.",
  ]);
  expect(describeWatchedEnd({ ...report, winner: null }, FIRST, names)[0]).toBe("Nobody won");
});

test("the figures are those of both sides", () => {
  expect(figuresOfBoth(report, 15_080)).toEqual([
    ["Length", "12:34"],
    ["Regulars lost", "95"],
    ["Swarm lost", "1,310"],
    ["Regulars spent", "6,400"],
    ["Swarm spent", "7,200"],
  ]);
});

test("the best of each side is told, and which point was fought over most", () => {
  const best = { kind: "rifle_squad", killed: 41, stands: false };
  const [first, second] = report.sides;
  if (!first || !second) throw new Error("there are two sides");
  const owners = [FIRST, SECOND, FIRST, SECOND];
  const taken = owners.map((owner, i) => ({ tick: 1000 * i, point: 1, owner }));
  const sides = [{ ...first, best }, second];
  expect(deedsOfBoth({ sides, taken }, names)).toEqual([
    {
      picture: { unit: "rifle_squad" },
      title: "Best of the Regulars",
      words: "A rifle squad killed 41 enemies before it fell.",
    },
    {
      picture: "point",
      title: "Most fought over",
      words: "The crossing was taken 4 times.",
    },
  ]);
});
