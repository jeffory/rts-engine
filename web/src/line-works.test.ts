import { describe, expect, test } from "vitest";
import { LAID, laidAs, TRENCH, workOf } from "./line-works.ts";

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
    const marks = { wall: false, wire: false };
    expect(workOf(marks)).toBe(TRENCH);
    expect(workOf({ ...marks, wall: true }).name).toBe("low_wall");
    expect(workOf({ ...marks, wire: true }).name).toBe("wire");
    for (const plan of [marks, { ...marks, wall: true }, { ...marks, wire: true }]) {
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
});
