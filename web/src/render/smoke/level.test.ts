import { expect, test } from "vitest";
import type { TerrainField } from "../../terrain/field.ts";
import { Level } from "./level.ts";

const SIZE = 64;
/** Ground with a height in metres for each cell. */
function ground(heightAt: (x: number, z: number) => number): TerrainField {
  const height = new Int16Array(SIZE * SIZE);
  for (let i = 0; i < height.length; i++) {
    height[i] = 100 * heightAt(i % SIZE, Math.floor(i / SIZE));
  }
  return { size: SIZE, height } as unknown as TerrainField;
}
const whole = { x0: 0, z0: 0, x1: SIZE, z1: SIZE };

test("smoke lies across trenches and thin walls instead of following them", () => {
  const level = new Level();
  // A trench two metres wide, and a wall of one.
  level.changed(
    ground((x) => (x === 20 || x === 21 ? 1 : x === 40 ? 6 : 3)),
    [whole],
  );
  for (const x of [18, 20, 21, 23, 38, 40, 42]) expect(level.at(x, 30), `${x}`).toBeCloseTo(3);
});

test("it still follows hills", () => {
  const level = new Level();
  level.changed(
    ground((x) => x / 10),
    [whole],
  );
  for (const x of [15, 30, 45]) expect(Math.abs(level.at(x, 30) - x / 10)).toBeLessThan(0.3);
});

test("a change is taken in piece by piece, and in the end all of it is", () => {
  const level = new Level();
  level.changed(
    ground(() => 3),
    [whole],
  );
  const raised = ground((x, z) => (x > 8 && x < 40 && z > 8 && z < 40 ? 5 : 3));
  level.changed(raised, [{ x0: 9, z0: 9, x1: 40, z1: 40 }]);
  level.advance(raised);
  expect([24, 60].map((at) => level.at(at, at)).includes(3), "not all at once").toBe(true);
  for (let i = 0; i < 20; i++) level.advance(raised);
  const fresh = new Level();
  fresh.changed(raised, [whole]);
  expect([...level.heights]).toEqual([...fresh.heights]);
  expect(level.at(24, 24)).toBeCloseTo(5);
});
