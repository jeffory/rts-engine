import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import { LAID, type LineWork, laidAs, TRENCH, whyCut, workOf } from "./line-works.ts";
import type { Section } from "./sim/trenches.ts";

const file = new URL("../../data/works.json", import.meta.url);
const works = JSON.parse(await readFile(file, "utf8"));

const LINE: [number, number][] = [
  [100, 200],
  [900, 200],
];

describe("what follows a line", () => {
  test("has an order and a question of its own each", () => {
    const all = [TRENCH, ...LAID];
    const orders = all.map((work) => Object.keys(work.order([1], LINE, false)));
    const questions = all.map((work) => Object.keys(work.ask(0, LINE)));
    for (const names of [orders, questions]) {
      expect(names.every((name) => name.length === 1)).toBe(true);
      expect(new Set(names.flat()).size).toBe(all.length);
    }
  });

  test("is told apart on the ground", () => {
    const marks = { wall: false, wire: false, mines: false };
    expect(workOf(marks)).toBe(TRENCH);
    expect(workOf({ ...marks, wall: true }).name).toBe("low_wall");
    expect(workOf({ ...marks, wire: true }).name).toBe("wire");
    expect(workOf({ ...marks, mines: true }).name).toBe("mines");
    const others = [{ wall: true }, { wire: true }, { mines: true }];
    for (const plan of [marks, ...others.map((other) => ({ ...marks, ...other }))]) {
      expect([TRENCH, ...LAID].filter((work) => work.is(plan))).toHaveLength(1);
    }
  });

  test("is found by its name, and the trench is not in the row", () => {
    expect(laidAs("low_wall")?.words.toDo).toBe("to lay");
    expect(laidAs("bunker")).toBeUndefined();
    expect(laidAs("trench")).toBeUndefined();
    for (const { card } of LAID) expect(card).toBeDefined();
  });

  test("tells how much of a wall is left", () => {
    const answer = new Int32Array([7, 120, -1, -1, 2, 0, 1, 2050, 3050, 1 << 14, 90, 0]);
    const wall = laidAs("low_wall");
    expect(wall?.read(answer.buffer)).toMatchObject({
      left: 7,
      most: 120,
      sections: [{ x: 20.5 }],
    });
  });

  test("has a number on its card if a side has only a few", () => {
    expect(laidAs("mines")?.card?.pace).toContain(` ${works.mines.most} `);
  });
});

describe("how long a line can be", () => {
  const [wall, mines] = ["low_wall", "mines"].map((name) => laidAs(name) as LineWork) as [
    LineWork,
    LineWork,
  ];
  const at = (x: number, z = 0, state: Section["state"] = "open"): Section => ({
    ...{ x, z, state },
    ...{ heading: Math.PI / 2, left: 1, obstacle: undefined },
  });
  /** As the simulation lays them out: 2.5 m apart, and 1 m aside by turns. */
  const row = (count: number) =>
    Array.from({ length: count }, (_, i) => at(1.25 + 2.5 * i, i % 2 === 0 ? 1 : -1));
  const metres = (count: number) => Array.from({ length: count }, (_, i) => at(i + 0.5));
  const line = (length: number): [number, number][] => [
    [0, 0],
    [length, 0],
  ];

  test("is counted in metres, and mines one by one", () => {
    expect([wall.unit.says(1), wall.unit.says(12)]).toEqual(["1 m", "12 m"]);
    expect([mines.unit.says(1), mines.unit.says(12)]).toEqual(["1 mine", "12 mines"]);
  });

  test("ends with what a side may have", () => {
    const walls = { left: 20, most: 120, sections: metres(20) };
    expect(whyCut(wall, line(24), walls)).toBe("then your side has all of its 120 m");
    expect(whyCut(wall, line(18), { ...walls, sections: metres(18) })).toBeUndefined();
    // 25 m are more than 12, and only ten mines.
    expect(whyCut(mines, line(25), { left: 12, most: 12, sections: row(10) })).toBeUndefined();
    const all = "then your side has all of its 12 mines";
    expect(whyCut(mines, line(60), { left: 12, most: 12, sections: row(12) })).toBe(all);
    expect(whyCut(mines, line(12), { left: 5, most: 12, sections: row(5) })).toBe(all);
  });

  test("can end before that, where some of it has no room", () => {
    const sections = row(12).map((s, i) => (i < 3 ? { ...s, state: "blocked" as const } : s));
    const cut = whyCut(mines, line(60), { left: 12, most: 12, sections });
    expect(cut).toBe("as long as one can be");
    expect(whyCut(TRENCH, line(150), { sections: metres(120) })).toBe(cut);
  });

  test("is not cut short because the last mine lies beside its end", () => {
    // One alone lies in the middle of up to 3.7 m.
    const one = { left: 12, most: 12, sections: [at(1.85, 1)] };
    expect(whyCut(mines, line(3.7), one)).toBeUndefined();
    expect(whyCut(TRENCH, line(20), { sections: metres(20) })).toBeUndefined();
  });
});
