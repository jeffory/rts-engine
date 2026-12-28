import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import type { Level, MatchSide } from "../sim/module.ts";
import { gainsOf, lessonOf, sharedLesson, signOf } from "./rank.ts";

const level = (after_s: number, hit_percent: number): Level => ({
  name: "Trained",
  after_s,
  hit_percent,
});

test("says what a level is good for", () => {
  expect(gainsOf(undefined)).toBe("");
  expect(gainsOf(level(10, 100))).toBe("");
  expect(gainsOf(level(10, 120))).toBe("Hits more often");
  expect(gainsOf(level(10, 140))).toBe("Hits much more often");
});

test("says how many hits do nothing", () => {
  expect(gainsOf({ ...level(10, 100), shrugs_off_percent: 10 })).toBe("Shrugs off 10% of hits");
  const both = { ...level(10, 120), shrugs_off_percent: 20 };
  expect(gainsOf(both)).toBe("Shrugs off 20% of hits, hits more often");
});

test("says how a whole side gets there", () => {
  const learns = [10, 20].map((percent) => ({
    ...level(10, 100),
    shrugs_off_percent: percent,
  }));
  const side = { side: "swarm", learns } as MatchSide;
  expect(sharedLesson(side)).toBe(
    "The whole swarm learns from what each one lives through in fights, also after its death: " +
      "it shrugs off 10% of hits, and in the end shrugs off 20% of hits",
  );
  expect(sharedLesson({ ...side, learns: null })).toBe("");
});

test("says how units get there", () => {
  expect(lessonOf([])).toBe("");
  expect(lessonOf([level(45, 120)])).toBe("Hits more often after 45 s in fights");
  expect(lessonOf([level(45, 120), level(120, 140)])).toBe(
    "Hits more often after 45 s in fights, and much more often after 2 min",
  );
});

test("every level in the game has a sign of its own, and beginners have none", async () => {
  type Learns = { levels: Level[] };
  const read = async (name: string) =>
    JSON.parse(await readFile(new URL(`../../../data/${name}.json`, import.meta.url), "utf8"));
  const sides = Object.values(
    (await read("sides")) as Record<string, { learns_together?: Learns }>,
  );
  const together = sides.flatMap((side) => side.learns_together ?? []);
  expect(together).not.toHaveLength(0);
  expect(signOf(0)).toBeUndefined();
  for (const { levels } of [(await read("experience")) as Learns, ...together]) {
    const signs = levels.map((_, i) => signOf(i + 1));
    expect(signs).not.toContain(undefined);
    expect(new Set(signs).size).toBe(levels.length);
  }
});
