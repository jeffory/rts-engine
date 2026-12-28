import { beforeEach, describe, expect, test } from "vitest";
import { AlertLog } from "./log.ts";
import type { News } from "./lookout.ts";

const news = (kind: News["kind"], x: number, ...units: number[]): News => ({
  kind,
  x,
  z: 0,
  units: units.map((unit) => ({ unit, kind: 0 })),
  joins: false,
});

let log: AlertLog;
/** Where units are that are still there. */
let there: Map<number, number>;
let edge: number;
beforeEach(() => {
  log = new AlertLog();
  there = new Map([1, 2, 3, 4, 5, 6].map((unit) => [unit, unit * 100]));
  edge = -1000;
});
const pass = (seconds: number, paused = false) => {
  for (let t = 0; t < seconds; t += 0.1) {
    log.pass(
      0.1,
      paused,
      (x) => x < edge,
      (unit) => {
        const x = there.get(unit);
        return x === undefined ? undefined : { x, z: 0 };
      },
    );
  }
};
const shown = () => log.shown.map(({ kind, x }) => `${kind} ${x}`);

describe("AlertLog", () => {
  test("lines go after a while, important ones later, and none during a pause", () => {
    log.add(news("attack", 100, 1));
    log.add(news("lost", 900));
    pass(60, true);
    expect(shown()).toEqual(["attack 100", "lost 900"]);
    pass(6);
    expect(shown()).toEqual(["attack 100", "lost 900"]);
    pass(5);
    expect(shown()).toEqual(["lost 900"]);
    pass(10);
    expect(shown()).toEqual([]);
  });

  test("a line goes as soon as its place was seen, also during a pause", () => {
    log.add(news("lost", 900));
    edge = 1000;
    pass(0.5, true);
    expect(shown()).toEqual(["lost 900"]);
    pass(1, true);
    expect(shown()).toEqual([]);
  });

  test("the place goes along with those it is about", () => {
    log.add(news("help", 0, 1, 2));
    log.add(news("better", 0, 4));
    there.set(1, 400);
    pass(0.1);
    expect(shown()).toEqual(["help 300", "better 400"]);
    there.delete(2);
    pass(0.1);
    expect(log.shown[0]).toMatchObject({ x: 400, units: [{ unit: 1 }] });
    // Nobody is left that it could be about.
    there.clear();
    pass(0.1);
    expect(log.all).toEqual([]);
  });

  test("the same again nearby is one line, and no new alert", () => {
    expect(log.add(news("lost", 0, 11))).toBe(true);
    pass(10);
    expect(log.add(news("lost", 20, 12))).toBe(false);
    expect(log.shown).toMatchObject([{ x: 20, units: [{ unit: 11 }, { unit: 12 }] }]);
    pass(10);
    expect(shown()).toEqual(["lost 20"]);
    pass(10);
    expect(log.add(news("lost", 20, 13))).toBe(true);
    expect(log.shown).toMatchObject([{ x: 20, units: [{ unit: 13 }] }]);
  });

  test("losses are one line wherever they were, and it leads to the last one", () => {
    log.add(news("lost", 0, 11));
    pass(10);
    // Somewhere else it is heard again.
    expect(log.add(news("lost", 200, 12, 13))).toBe(true);
    pass(10);
    expect(log.shown).toMatchObject([
      { x: 200, units: [{ unit: 11 }, { unit: 12 }, { unit: 13 }] },
    ]);
    expect(log.next?.x).toBe(200);
    pass(7);
    expect(shown()).toEqual([]);
    // After a while without any it begins again.
    log.add(news("lost", 400, 14));
    expect(log.shown).toMatchObject([{ x: 400, units: [{ unit: 14 }] }]);
    expect(log.all.map(({ x }) => x)).toEqual([400, 200, 0]);
  });

  test("losses never take the line of a building that is attacked", () => {
    log.add({ ...news("raid", 0), structure: 1 });
    for (let i = 1; i < 30; i++) log.add(news("lost", i * 100, i));
    log.add(news("point-losing", 5000));
    log.add(news("fallen", 6000));
    log.add(news("lost", 7000, 40));
    expect(shown()).toContain("raid 0");
    expect(shown()).toHaveLength(3);
  });

  test("whoever joins a fight is added to its line, if that is still there", () => {
    log.add(news("attack", 100, 1));
    expect(log.add({ ...news("attack", 120, 2), joins: true })).toBe(false);
    expect(log.shown).toMatchObject([{ units: [{ unit: 1 }, { unit: 2 }] }]);
    pass(9);
    expect(log.add({ ...news("attack", 100, 3), joins: true })).toBe(false);
    expect(shown()).toEqual([]);
  });

  test("a bunker that fell is no longer in danger", () => {
    log.add({ ...news("bunker", 0), structure: 4, percent: 40 });
    log.add({ ...news("bunker", 300), structure: 5, percent: 30 });
    expect(log.add({ ...news("fallen", 0), structure: 4 })).toBe(true);
    expect(shown()).toEqual(["bunker 300", "fallen 0"]);
    expect(log.all.map(({ kind }) => kind)).toEqual(["fallen", "bunker"]);
  });

  test("three lines are enough, and important ones stay", () => {
    log.add(news("lost", 900));
    for (const unit of [1, 2, 3, 4]) log.add(news("attack", unit * 100, unit));
    expect(shown()).toEqual(["lost 900", "attack 300", "attack 400"]);
  });

  test("the key goes from the last one to the ones before, and round again", () => {
    expect(log.next).toBeUndefined();
    for (const x of [100, 300, 500]) log.add(news("lost", x));
    const go = () => {
      const next = log.next;
      if (next) log.visit(next);
      return next?.x;
    };
    expect([go(), go(), go(), go()]).toEqual([500, 300, 100, 500]);
    log.add(news("lost", 700));
    expect([go(), go()]).toEqual([700, 500]);
    // After a click it goes on from there.
    const [, , third] = log.all;
    if (third) log.visit(third);
    expect(go()).toBe(100);
    log.clear();
    expect(log.next).toBeUndefined();
  });

  test("what happened in one place is one stop on that way", () => {
    for (const x of [100, 500, 510]) log.add(news("lost", x));
    log.add(news("attack", 500, 5));
    log.add(news("lost", 900));
    const stops: (number | undefined)[] = [];
    for (let i = 0; i < 4; i++) {
      const { next } = log;
      if (next) log.visit(next);
      stops.push(next?.x);
    }
    expect(stops).toEqual([900, 500, 100, 900]);
  });

  test("it does not remember more than anybody would go back to", () => {
    for (let i = 0; i < 40; i++) log.add(news("lost", i * 100));
    expect(log.all.length).toBeLessThanOrEqual(10);
    expect(log.all[0]?.x).toBe(3900);
  });
});
