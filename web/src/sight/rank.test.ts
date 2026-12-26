import { readFile } from "node:fs/promises";
import { expect, test } from "vitest";
import type { Level } from "../sim/module.ts";
import { gainsOf, lessonOf, signOf } from "./rank.ts";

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

test("says how units get there", () => {
  expect(lessonOf([])).toBe("");
  expect(lessonOf([level(45, 120)])).toBe("Hits more often after 45 s in fights");
  expect(lessonOf([level(45, 120), level(120, 140)])).toBe(
    "Hits more often after 45 s in fights, and much more often after 2 min",
  );
});

test("every level in the game has a sign of its own, and beginners have none", async () => {
  const file = new URL("../../../data/experience.json", import.meta.url);
  const { levels } = JSON.parse(await readFile(file, "utf8")) as { levels: Level[] };
  const signs = levels.map((_, i) => signOf(i + 1));
  expect(signOf(0)).toBeUndefined();
  expect(signs).not.toContain(undefined);
  expect(new Set(signs).size).toBe(levels.length);
});
