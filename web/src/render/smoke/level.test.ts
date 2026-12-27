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

/** What the smoothed ground is, cell by cell and without any haste. */
function plain({ height }: TerrainField): number[] {
  let values = Array.from(height, (cm) => Math.fround(cm / 100));
  const steps = [
    [Math.max, 2],
    [Math.min, 4],
    [Math.max, 2],
    [(...all: number[]) => all.reduce((sum, one) => sum + one), 1],
  ] as const;
  const within = (v: number) => Math.min(SIZE - 1, Math.max(0, v));
  for (const [join, reach] of steps) {
    const off = Array.from({ length: 2 * reach + 1 }, (_, k) => k - reach);
    for (const [dx, dz] of [
      [1, 0],
      [0, 1],
    ] as const) {
      const from = values;
      values = from.map((_, i) => {
        const [x, z] = [i % SIZE, Math.floor(i / SIZE)];
        const cells = off.map((k) => from[within(z + k * dz) * SIZE + within(x + k * dx)] ?? 0);
        return Math.fround(join(...cells));
      });
    }
  }
  return values.map((sum) => Math.fround(sum / 9));
}
/** Hills with holes, walls and single stones in them, also along the edges. */
const rough = ground((x, z) => {
  const chance = ((x * 7919 + z * 104729 + ((x * z) % 97) * 31) % 101) / 101;
  return Math.round(100 * (3 + Math.sin(x / 9) + (chance > 0.9 ? 2 : chance < 0.1 ? -2 : 0))) / 100;
});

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

test("holes and stones are left out, dents and hills kept, and nothing is different at the edges", () => {
  const level = new Level();
  level.changed(rough, [whole]);
  expect([...level.heights]).toEqual(plain(rough));
});

test("the graphics card gets the picture again only when it is another one", () => {
  const level = new Level();
  const flat = ground(() => 3);
  level.changed(flat, [whole]);
  const before = level.texture.version;
  // One hole of a shell, which smoke lies across.
  const holed = ground((x, z) => (Math.hypot(x - 30, z - 30) < 1.5 ? 2 : 3));
  level.changed(holed, [{ x0: 28, z0: 28, x1: 33, z1: 33 }]);
  for (let i = 0; i < 5; i++) level.advance(holed);
  expect(level.texture.version).toBe(before);
  const dug = ground((x, z) => (Math.hypot(x - 30, z - 30) < 9 ? 2 : 3));
  level.changed(dug, [{ x0: 21, z0: 21, x1: 40, z1: 40 }]);
  for (let i = 0; i < 5; i++) level.advance(dug);
  expect(level.texture.version).toBeGreaterThan(before);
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
