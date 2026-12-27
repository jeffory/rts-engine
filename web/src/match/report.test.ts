import { expect, test } from "vitest";
import { describeMatchEnd, figuresOf, type MatchReport, stepsOf } from "./report.ts";

const side = { side: "", spent: 0, supplies: 0, lost: 0, killed: 0, points: [] };
const report: MatchReport = {
  over: true,
  winner: 0,
  every_s: 10,
  sides: [
    { ...side, player: 1, spent: 999, killed: 5, lost: 80 },
    { ...side, player: 0, spent: 640, killed: 80, lost: 5 },
  ],
};

test("a match is won, lost, or lost by both, and it says what has fallen", () => {
  const mains = { ours: "hive", theirs: "command_post" };
  expect(describeMatchEnd("won", { winner: 0 }, mains)).toEqual([
    "You won the match",
    "Their command post has fallen.",
  ]);
  expect(describeMatchEnd("lost", { winner: 1 }, mains)).toEqual([
    "You lost the match",
    "Your hive has fallen.",
  ]);
  expect(describeMatchEnd("lost", { winner: null }, mains)[0]).toBe("Nobody won");
});

test("the figures are those of the player", () => {
  expect(figuresOf(report, 20 * 754, 0)).toEqual([
    ["Length", "12:34"],
    ["Enemies killed", "80"],
    ["Your losses", "5"],
    ["Supplies spent", "640"],
  ]);
});

test("points over time are steps, with the most of them at the top", () => {
  expect(stepsOf([0, 2, 4], 4)).toBe("M0 60.0H240.0V30.0H480.0V0.0");
  expect(stepsOf([1], 4)).toBeUndefined();
});
