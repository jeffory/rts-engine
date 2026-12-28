import { expect, test } from "vitest";
import {
  courseOf,
  deedsOf,
  describeMatchEnd,
  figuresOf,
  type MatchReport,
  momentsOf,
} from "./report.ts";

const side = {
  ...{ side: "", spent: 0, supplies: 0, lost: 0, killed: 0, points: [] },
  ...{ best: null, least_percent: 100, least_at: 0 },
};
const [US, THEM] = [0, 1];
const report: MatchReport = {
  over: true,
  winner: US,
  every_s: 10,
  taken: [],
  sides: [
    { ...side, player: THEM, spent: 999, killed: 5, lost: 80 },
    { ...side, player: US, spent: 6400, supplies: 70, killed: 80, lost: 5 },
  ],
};
const names = {
  ours: "hive",
  theirs: "command_post",
  points: ["Fuel dump", "The crossing", "Old pumps"],
};
const taken = (...all: [seconds: number, point: number, owner: number | null][]) => ({
  taken: all.map(([seconds, point, owner]) => ({ tick: 20 * seconds, point, owner })),
});

test("a match is won, lost, or lost by both, and it says what has fallen", () => {
  expect(describeMatchEnd("won", { winner: US }, names)).toEqual([
    "You won",
    "Their command post has fallen.",
  ]);
  expect(describeMatchEnd("lost", { winner: THEM }, names)).toEqual([
    "You lost",
    "Your hive has fallen.",
  ]);
  expect(describeMatchEnd("lost", { winner: null }, names)[0]).toBe("Nobody won");
});

test("the figures are those of the player, and whoever lost sees what was left over", () => {
  const figures = [
    ["Length", "12:34"],
    ["Enemies killed", "80"],
    ["Your losses", "5"],
    ["Supplies spent", "6,400"],
  ];
  expect(figuresOf("won", report, 20 * 754, US)).toEqual(figures);
  expect(figuresOf("lost", report, 20 * 754, US)).toEqual([
    ...figures,
    ["Supplies never spent", "70"],
  ]);
});

test("the course says from when on each side has how many points", () => {
  const all = taken([30, 0, US], [40, 1, THEM], [40, 2, THEM], [90, 0, THEM], [95, 1, null]);
  expect(courseOf(all, US)).toEqual([
    { tick: 0, ours: 0, theirs: 0 },
    { tick: 600, ours: 1, theirs: 0 },
    { tick: 800, ours: 1, theirs: 2 },
    { tick: 1800, ours: 0, theirs: 3 },
    { tick: 1900, ours: 0, theirs: 2 },
  ]);
  expect(courseOf(taken([0, 0, US]), US), "had from the beginning").toEqual([
    { tick: 0, ours: 1, theirs: 0 },
  ]);
});

test("two moments say how it turned round", () => {
  const back = taken([10, 0, US], [20, 1, THEM], [30, 2, THEM], [60, 1, US]);
  expect(momentsOf("won", back, US, names)).toEqual([
    { tick: 600, words: "Only the Fuel dump was yours" },
    { tick: 1200, words: "You took the crossing" },
  ]);
  const gone = taken([10, 0, US], [20, 1, US], [30, 2, THEM], [60, 1, THEM]);
  expect(momentsOf("lost", gone, US, names)).toEqual([
    { tick: 400, words: "You were ahead" },
    { tick: 1200, words: "You lost the crossing" },
  ]);
});

test("of several bad moments it is the last one, and never one before there was any point", () => {
  const twice = taken([10, 0, THEM], [20, 1, US], [30, 2, US], [60, 2, THEM], [90, 2, US]);
  expect(momentsOf("won", twice, US, names)).toEqual([
    { tick: 1200, words: "Only the crossing was yours" },
    { tick: 1800, words: "You took the Old pumps" },
  ]);
  expect(momentsOf("won", taken([10, 0, THEM], [20, 1, US], [30, 2, US]), US, names)).toEqual([]);
});

test("whoever was ahead all the time has no such moments", () => {
  expect(momentsOf("won", taken([10, 0, US], [20, 1, US]), US, names)).toEqual([]);
  expect(momentsOf("lost", taken([10, 0, THEM]), US, names)).toEqual([]);
  expect(momentsOf("lost", taken(), US, names)).toEqual([]);
});

const withOurs = (more: object, theirs: object = {}): MatchReport["sides"] => [
  { ...side, player: THEM, ...theirs },
  { ...side, player: US, ...more },
];

test("it tells of the best unit, of how close it was, and of the longest hold", () => {
  const best = { kind: "carver_pack", killed: 23, stands: true };
  const sides = withOurs({ best, least_percent: 30, least_at: 20 * 380 }, { least_percent: 0 });
  const all = { sides, ...taken([10, 0, US], [500, 0, THEM], [100, 2, US]) };
  expect(deedsOf("won", all, 20 * 700, US, names)).toEqual([
    {
      picture: { unit: "carver_pack" },
      title: "Best of all",
      words: "A carver pack killed 23 enemies and is still there.",
    },
    {
      picture: { building: "hive" },
      title: "Close",
      words: "At 6:20 your hive had only 30% left.",
    },
    {
      picture: "point",
      title: "Longest hold",
      words: "You held the Old pumps for 10:00, until the end.",
    },
  ]);
});

test("whoever lost hears how close it was for the others", () => {
  const best = { kind: "heavy_vehicle", killed: 8, stands: false };
  const sides = withOurs({ best, least_percent: 0 }, { least_percent: 40, least_at: 20 * 65 });
  const [first, second] = deedsOf("lost", { sides, taken: [] }, 20 * 700, US, names);
  expect(first?.words).toBe("A tank killed 8 enemies before it fell.");
  expect(second).toEqual({
    picture: { building: "command_post" },
    title: "Nearly",
    words: "At 1:05 their command post had only 40% left.",
  });
});

test("nothing is told that is not worth it", () => {
  const best = { kind: "rifle_squad", killed: 1, stands: true };
  const all = {
    sides: withOurs({ best, least_percent: 90 }),
    ...taken([10, 0, US], [40, 0, THEM]),
  };
  expect(deedsOf("won", all, 20 * 700, US, names)).toEqual([]);
});

test("a point that nobody could keep is worth telling as well", () => {
  const all = taken([10, 1, US], [40, 1, THEM], [70, 1, US], [100, 1, THEM]);
  expect(deedsOf("lost", { sides: withOurs({}), ...all }, 20 * 700, US, names)).toEqual([
    { picture: "point", title: "Most fought over", words: "The crossing was taken 4 times." },
  ]);
  const pumps = { ...all, taken: all.taken.map((change) => ({ ...change, point: 2 })) };
  const [told] = deedsOf("lost", { sides: withOurs({}), ...pumps }, 20 * 700, US, names);
  expect(told?.words).toBe("The Old pumps were taken 4 times.");
});
