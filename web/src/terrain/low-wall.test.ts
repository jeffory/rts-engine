import { describe, expect, test } from "vitest";
import { Surface, TerrainField } from "./field.ts";
import { buildChunk } from "./mesher.ts";
import { explode, simulate } from "./testing.ts";

type Point = readonly [x: number, z: number];

/** A finished wall along a line, in metres. */
const walled = (line: readonly Point[], map: object = {}) =>
  simulate({
    size_m: 96,
    low_walls: [line.map(([x, z]) => [x * 100, z * 100])],
    ...map,
  });

/** Every `step` metres along a line, with the way that is to its right. */
function* along([[ax, az], [bx, bz]]: readonly [Point, Point], step = 0.1) {
  const length = Math.hypot(bx - ax, bz - az);
  const [dx, dz] = [(bx - ax) / length, (bz - az) / length];
  for (let t = 0; t <= length; t += step) {
    yield { t, x: ax + dx * t, z: az + dz * t, right: [-dz, dx] as const };
  }
}

interface Sack {
  x: number;
  y: number;
  z: number;
  long: number;
  high: number;
}

/** All sacks of a map, from all of its chunks. */
function sacksOf(patch: ArrayBuffer): Sack[] {
  const drawn = new TerrainField({ bare: true });
  drawn.apply(patch);
  const chunks = (drawn.size / 32) ** 2;
  return Array.from({ length: chunks }, (_, i) => buildChunk(drawn, i).sacks).flatMap(
    ({ place, tone }) => {
      const count = place.length / 16;
      expect(tone.length).toBe(count * 3);
      return Array.from({ length: count }, (_, i) => {
        const m = place.subarray(i * 16, i * 16 + 16);
        const [x = 0, y = 0, z = 0] = m.subarray(12, 15);
        return {
          x,
          y,
          z,
          long: Math.hypot(m[0] ?? 0, m[1] ?? 0, m[2] ?? 0),
          high: Math.hypot(m[4] ?? 0, m[5] ?? 0, m[6] ?? 0),
        };
      });
    },
  );
}

/** Awkward ones too: a cell to the side for every two, or for every four or so. */
const LINES: readonly (readonly [Point, Point])[] = [
  [
    [20.5, 40.5],
    [70.5, 40.5],
  ],
  [
    [30.5, 20.5],
    [30.5, 70.5],
  ],
  [
    [20.5, 20.5],
    [60.5, 60.5],
  ],
  [
    [20.5, 60.5],
    [70.5, 35.5],
  ],
  [
    [20.5, 30.5],
    [74.5, 44.5],
  ],
];

/**
 * The page knows a line only by its cells. At 45 degrees all of those that are not
 * on it are on the same side, 0.7 m away.
 */
const OFF_M = 0.36;

describe("a low wall", () => {
  test("lies on the ground, which is drawn and driven on as if it were not there", async () => {
    const { field, patch } = await walled(LINES[0] ?? []);
    const drawn = new TerrainField({ bare: true });
    drawn.apply(patch);
    expect(field.surface[field.index(40, 40)]).toBe(Surface.LowWall3);
    expect(field.heightAt(40.5, 40.5)).toBeCloseTo(0.86);
    expect(field.bridged(40.5, 40.5)).toBe(0);
    expect(drawn.heightAt(40.5, 40.5)).toBe(0);
    // Whoever stands close to it stands on the ground.
    for (const z of [39.9, 41.1]) expect(field.heightAt(40.5, z)).toBe(0);
    expect(field.dugAt(40.5, 40.5)).toBe(0);
    expect(field.bareHeight(field.index(40, 40))).toBe(0);
  });

  test.each(LINES)("runs from %j to %j, and not in steps from cell to cell", async (...line) => {
    const { field, patch } = await walled(line);
    const sacks = sacksOf(patch);
    const length = Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]);
    expect(sacks.length / length).toBeGreaterThan(12);
    expect(sacks.length / length).toBeLessThan(18);
    for (const { t, x, z, right } of along(line)) {
      const near = [-OFF_M, 0, OFF_M].map((off) =>
        field.heightAt(x + right[0] * off, z + right[1] * off),
      );
      expect(Math.max(...near), `at ${t} m`).toBeGreaterThan(0.8);
      for (const side of [-0.9, 0.9]) {
        const beside = field.heightAt(x + right[0] * side, z + right[1] * side);
        expect(beside, `beside it at ${t} m`).toBe(0);
      }
      if (t < 0.6 || t > length - 0.6) continue;
      // Every course goes on, without a hole that somebody could look through.
      for (const [low, high] of [
        [0, 0.2],
        [0.2, 0.4],
        [0.4, 0.6],
        [0.6, 0.9],
      ] as const) {
        const course = sacks.filter(({ y }) => y > low && y <= high);
        const nearest = Math.min(...course.map((s) => Math.hypot(s.x - x, s.z - z)));
        expect(nearest, `from ${low} m up, at ${t} m`).toBeLessThan(0.6);
      }
    }
    for (const { x, z } of sacks) {
      const [ax, az] = line[0];
      const [dx, dz] = [(line[1][0] - ax) / length, (line[1][1] - az) / length];
      expect(Math.abs((x - ax) * dz - (z - az) * dx)).toBeLessThan(0.28 + OFF_M);
    }
  });

  test("has every sack in one chunk only", async () => {
    // One along the border between two chunks, and one across the next.
    const { patch } = await simulate({
      size_m: 96,
      low_walls: [
        [
          [1000, 3150],
          [8000, 3150],
        ],
        [
          [4050, 3350],
          [4050, 8000],
        ],
      ],
    });
    const places = sacksOf(patch).map(({ x, y, z }) =>
      [x, y, z].map((v) => v.toFixed(2)).join(" "),
    );
    expect(new Set(places).size).toBe(places.length);
  });

  test("goes up and down with the ground", async () => {
    const hills = { seed: 5, height_cm: 300, scale_cm: 3000 };
    const { patch, field } = await walled(LINES[3] ?? [], { hills });
    const drawn = new TerrainField({ bare: true });
    drawn.apply(patch);
    const above = sacksOf(patch).map(({ x, y, z }) => y - drawn.heightAt(x, z));
    expect(Math.min(...above)).toBeGreaterThan(-0.1);
    expect(Math.max(...above)).toBeLessThan(0.95);
    for (const { x, z } of along(LINES[3] ?? [[0, 0] as const, [0, 0] as const], 3)) {
      const over = field.heightAt(x, z) - drawn.heightAt(x, z);
      if (over > 0.1) expect(over).toBeCloseTo(0.86, 1);
    }
  });

  test("grows course by course", async () => {
    const { field, patch } = await walled(LINES[0] ?? []);
    const heights = [Surface.LowWall1, Surface.LowWall2, Surface.LowWall3].map((surface) => {
      const drawn = new TerrainField({ bare: true });
      drawn.apply(patch);
      for (let x = 20; x < 71; x++) drawn.surface[drawn.index(x, 40)] = surface;
      const sacks = buildChunk(drawn, 4).sacks.place;
      let top = 0;
      for (let i = 0; i < sacks.length; i += 16) top = Math.max(top, sacks[i + 13] ?? 0);
      return { top, count: sacks.length / 16 };
    });
    const [one, two, three] = heights;
    expect(one?.top).toBeLessThan((two?.top ?? 0) - 0.15);
    expect(two?.top).toBeLessThan((three?.top ?? 0) - 0.15);
    expect(one?.count).toBeLessThan(two?.count ?? 0);
    expect(two?.count).toBeLessThan(three?.count ?? 0);
    expect(field.heightAt(40.5, 40.5)).toBeGreaterThan(three?.top ?? 1);
  });

  test("lies about after a tank, and is not in anybody's way then", async () => {
    const { field, patch } = await walled(LINES[0] ?? []);
    const drawn = new TerrainField({ bare: true });
    drawn.apply(patch);
    for (let x = 38; x < 43; x++) drawn.surface[drawn.index(x, 40)] = Surface.BrokenWall0;
    const { place } = buildChunk(drawn, 4).sacks;
    const tops: number[] = [];
    for (let i = 0; i < place.length; i += 16) {
      const x = place[i + 12] ?? 0;
      if (x > 39 && x < 42) tops.push(place[i + 13] ?? 0);
    }
    expect(tops.length).toBeGreaterThan(8);
    expect(Math.max(...tops)).toBeLessThan(0.2);
    expect(field.heightAt(40.5, 40.5)).toBeGreaterThan(0.8);
  });

  test("a shell leaves a gap in it, and whatever is beside that is damaged", async () => {
    const { sim, field, patch } = await walled(LINES[0] ?? []);
    explode(sim, 45.5, 40.5, 3, 1);
    const change = sim.terrain() ?? new ArrayBuffer(0);
    field.apply(change);
    const drawn = new TerrainField({ bare: true });
    drawn.apply(patch);
    drawn.apply(change);
    expect(field.surface[field.index(45, 40)]).toBe(Surface.Scorched);
    expect(field.surface[field.index(49, 40)]).toBe(Surface.BrokenWall2);
    expect(field.heightAt(45.5, 40.5)).toBeLessThan(0);
    expect(field.heightAt(49.5, 40.5)).toBeCloseTo(0.6, 1);
    const { place } = buildChunk(drawn, 4).sacks;
    const near = (x: number) => {
      let count = 0;
      for (let i = 0; i < place.length; i += 16) {
        if (Math.abs((place[i + 12] ?? 0) - x) < 0.5) count++;
      }
      return count;
    };
    expect(near(45.5)).toBe(0);
    expect(near(49.5)).toBeGreaterThan(3);
    expect(near(49.5)).toBeLessThan(near(58.5));
  });

  test("changes on the page as if it had been like that from the beginning", async () => {
    const { sim, field, patch } = await walled(LINES[3] ?? []);
    const [ax, az] = [44, 48.75];
    explode(sim, ax, az, 2, 1);
    const change = sim.terrain() ?? new ArrayBuffer(0);
    field.apply(change);
    const words = new Int32Array(patch.slice(0));
    const fresh = new TerrainField();
    fresh.apply(words.buffer);
    fresh.apply(change);
    const other = new TerrainField();
    // A battle that starts with it.
    other.size = fresh.size;
    [other.height, other.original, other.surface] = [fresh.height, fresh.original, fresh.surface];
    other.findWalls();
    for (let z = 40; z < 58; z += 0.31) {
      for (let x = 30; x < 60; x += 0.31) {
        expect(field.heightAt(x, z)).toBeCloseTo(other.heightAt(x, z), 5);
      }
    }
  });
});

describe("whoever stands near a low wall", () => {
  test("finds out which way it is, how far and how high", async () => {
    const { field } = await walled(LINES[0] ?? []);
    const south = field.wallNear(40.5, 41.4);
    expect(south?.away).toBeCloseTo(0.9);
    expect(south?.high).toBeCloseTo(0.86);
    expect(south?.way).toBeCloseTo(0);
    const north = field.wallNear(40.5, 39.3);
    expect(north?.away).toBeCloseTo(1.2);
    expect(Math.abs(north?.way ?? 0)).toBeCloseTo(Math.PI);
    // Two rows of people have room behind it.
    expect(field.wallNear(40.5, 42.5)?.away).toBeCloseTo(2);
    expect(field.wallNear(40.5, 43.2)).toBeUndefined();
    expect(field.wallNear(40.5, 80)).toBeUndefined();
    // Past its end it is at the side.
    expect(field.wallNear(72, 40.5)?.way).toBeCloseTo(-Math.PI / 2);
  });

  test("measures its height from where they stand", async () => {
    const { field } = await walled(LINES[0] ?? [], {
      hills: { seed: 5, height_cm: 300, scale_cm: 3000 },
    });
    for (let x = 22; x < 69; x += 5.3) {
      const wall = field.wallNear(x, 41.6);
      const here = field.heightAt(x, 41.6);
      expect(here + (wall?.high ?? 0)).toBeCloseTo(field.heightAt(x, 40.5), 1);
    }
  });

  test("does not count what is too low to hide behind", async () => {
    const { field } = await walled(LINES[0] ?? []);
    for (let x = 20; x < 71; x++) field.surface[field.index(x, 40)] = Surface.LowWall1;
    field.findWalls();
    expect(field.wallNear(40.5, 41.4)).toBeUndefined();
  });
});
