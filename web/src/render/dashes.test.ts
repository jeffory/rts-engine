import { describe, expect, test } from "vitest";
import { awayFrom, dashesAlong } from "./dashes.ts";

type Points = [number, number][];
const across: Points = [
  [0, 0],
  [10, 0],
];

describe("dashes", () => {
  test("lie at even distances, measured back from the end", () => {
    const xs = (from: number) => {
      const line: Points = [
        [from, 0],
        [10, 0],
      ];
      return dashesAlong(line, 3).map(({ x }) => x);
    };
    expect(xs(0)).toEqual([7, 4, 1]);
    expect(xs(2.5), "so they stay put while somebody walks").toEqual([7, 4]);
  });

  test("go round corners and point along the line", () => {
    const all = dashesAlong([...across, [10, 5]], 4);
    expect(all.map(({ x, z }) => [x, z])).toEqual([
      [10, 1],
      [7, 0],
      [3, 0],
    ]);
    expect(all.map(({ heading }) => Math.round((heading * 180) / Math.PI))).toEqual([180, 90, 90]);
  });

  test("there are none without a line", () => {
    expect(dashesAlong([], 3)).toEqual([]);
    expect(dashesAlong([[4, 4]], 3)).toEqual([]);
  });

  test("can be left out where another line runs already", () => {
    const back = dashesAlong([...across, [30, 0]], 5);
    expect(back.map(({ x }) => x)).toEqual([25, 20, 15, 10, 5]);
    const line: Points = [
      [12, 2],
      [30, 1],
    ];
    expect(awayFrom(back, line, 4).map(({ x }) => x)).toEqual([5]);
    expect(awayFrom(back, [], 4)).toEqual(back);
  });
});
