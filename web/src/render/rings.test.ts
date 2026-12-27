import { expect, test } from "vitest";
import { TerrainField } from "../terrain/field.ts";
import type { GroundMarks } from "./ground-marks.ts";
import { ring } from "./rings.ts";

/** How high each piece of a ring around 32, 32 is. */
function heights(heightAt: (x: number, z: number) => number): number[] {
  const ground = Object.assign(new TerrainField(), { heightAt });
  const found: number[] = [];
  const marks = {
    add: (...piece: readonly number[]) => found.push(piece[6] ?? Number.NaN),
  } as unknown as GroundMarks;
  ring(marks, ground, { x: 32, z: 32 }, 3, 0.2, 0xffffff);
  return found;
}

test("a ring lies on a slope, and level across a trench", () => {
  const slope = heights((x) => x * 0.1);
  expect(Math.max(...slope) - Math.min(...slope)).toBeCloseTo(0.6, 1);
  const trench = heights((x) => (Math.abs(x - 32) < 1 ? -1.6 : 0.3));
  expect(new Set(trench)).toEqual(new Set([0.3]));
  // The same for one that comes down on the ground beside it.
  const beside = heights((x) => (Math.abs(x - 30) < 1 ? -1.6 : 0.3));
  expect(new Set(beside)).toEqual(new Set([0.3]));
});
