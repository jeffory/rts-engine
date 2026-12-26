import { describe, expect, test } from "vitest";
import { Surface, type TerrainField } from "./field.ts";
import { buildChunk, type ChunkMesh } from "./mesher.ts";
import { explode, simulate } from "./testing.ts";
import { LEDGE_DEEP_M, LEDGE_M, LEDGE_NUMBERS } from "./timber.ts";

type Point = [x: number, y: number, z: number];
type Line = [number, number][];

interface Stretch {
  a: Point;
  b: Point;
  normal: [x: number, z: number];
}

const all = (field: TerrainField): ChunkMesh[] =>
  Array.from({ length: (field.size / 32) ** 2 }, (_, i) => buildChunk(field, i));

function stretches(meshes: readonly ChunkMesh[]): Stretch[] {
  return meshes.flatMap(({ ledge }) =>
    Array.from({ length: ledge.length / LEDGE_NUMBERS }, (_, i) => {
      const at = (k: number) => ledge[i * LEDGE_NUMBERS + k] ?? Number.NaN;
      return { a: [at(0), at(1), at(2)], b: [at(3), at(4), at(5)], normal: [at(6), at(7)] };
    }),
  );
}

/** Every corner of everything made of wood. */
function points({ timber: { position } }: ChunkMesh): Point[] {
  return Array.from({ length: position.length / 3 }, (_, i) => {
    const at = (k: number) => position[i * 3 + k] ?? Number.NaN;
    return [at(0), at(1), at(2)];
  });
}

const metres = (list: readonly Stretch[]) =>
  list.reduce((sum, { a, b }) => sum + Math.hypot(b[0] - a[0], b[2] - a[2]), 0);

/** How far a point is from a wall, and how far along it, from 0 to 1 at its ends. */
function from({ a, b, normal }: Stretch, [x, , z]: Point): { out: number; t: number } {
  const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
  const t = ((x - a[0]) * dx + (z - a[2]) * dz) / (dx * dx + dz * dz);
  return { out: (x - a[0]) * normal[0] + (z - a[2]) * normal[1], t };
}

const straight: { size_m: number; trenches: Line[] } = {
  size_m: 96,
  trenches: [
    [
      [1000, 4830],
      [8600, 4830],
    ],
  ],
};
/** Bends, two branches, dead ends and chunk borders, all off the grid. */
const awkward: { size_m: number; trenches: Line[] } = {
  size_m: 96,
  trenches: [
    [
      [500, 4000],
      [3100, 2900],
      [5200, 4300],
      [9000, 3300],
    ],
    [
      [3200, 3000],
      [3300, 8000],
    ],
    [
      [5200, 4300],
      [6700, 7100],
    ],
  ],
};

describe("the ledge in a trench", () => {
  test("runs along both walls, on the floor", async () => {
    const { field } = await simulate(straight);
    const list = stretches(all(field));
    for (const side of [-1, 1]) {
      const wall = list.filter(({ normal }) => normal[1] * side > 0.8);
      expect(metres(wall)).toBeGreaterThan(73);
    }
    for (const { a, normal } of list) {
      const floor = field.heightAt(a[0] + normal[0] * 0.5, a[2] + normal[1] * 0.5);
      expect(Math.abs(a[1] - floor)).toBeLessThan(0.1);
      expect(Math.hypot(...normal)).toBeCloseTo(1);
    }
  });

  test("has its edge a metre up, where the numbers say", async () => {
    const { field } = await simulate(straight);
    const mesh = buildChunk(field, 4);
    const list = stretches([mesh]);
    expect(list.length).toBeGreaterThan(60);
    const found = points(mesh);
    for (const stretch of list) {
      const edge = found.filter((point) => {
        const { out, t } = from(stretch, point);
        const up = point[1] - stretch.a[1];
        return (
          Math.abs(out - LEDGE_DEEP_M) < 0.01 && Math.abs(up - LEDGE_M) < 0.1 && t > -0.6 && t < 1.6
        );
      });
      expect(edge.length).toBeGreaterThan(1);
    }
  });

  test("leaves room on the floor to walk between both sides", async () => {
    const { field } = await simulate(straight);
    const list = stretches(all(field));
    const [north, south] = [1, -1].map((side) =>
      list.filter(({ normal }) => normal[1] * side > 0.8),
    );
    let opposite = 0;
    for (const wall of north ?? []) {
      for (const { a, b } of south ?? []) {
        for (const foot of [a, b]) {
          const { out, t } = from(wall, foot);
          // The ends are round, and nobody passes there.
          if (t < 0 || t > 1 || foot[0] < 12 || foot[0] > 84) continue;
          opposite++;
          expect(out - 2 * LEDGE_DEEP_M).toBeGreaterThan(0.55);
        }
      }
    }
    expect(opposite).toBeGreaterThan(70);
  });

  test("has no gaps at bends, branches, ends or the borders of chunks", async () => {
    const { field } = await simulate(awkward);
    const list = stretches(all(field));
    expect(metres(list)).toBeGreaterThan(250);
    const ends = new Map<string, number>();
    for (const { a, b } of list) {
      for (const [x, , z] of [a, b]) {
        const key = `${x.toFixed(3)},${z.toFixed(3)}`;
        ends.set(key, (ends.get(key) ?? 0) + 1);
      }
    }
    expect([...ends].filter(([, count]) => count !== 2)).toEqual([]);
  });

  test("agrees with the next chunk about where its corners are", async () => {
    const { field } = await simulate(awkward);
    const ends = new Map<string, { foot: Point; meshes: Set<ChunkMesh> }>();
    for (const mesh of all(field)) {
      for (const { a, b } of stretches([mesh])) {
        for (const foot of [a, b]) {
          const key = foot.map((v) => v.toFixed(3)).join();
          const end = ends.get(key) ?? { foot, meshes: new Set() };
          ends.set(key, { foot, meshes: end.meshes.add(mesh) });
        }
      }
    }
    const shared = [...ends.values()].filter((end) => end.meshes.size === 2);
    expect(shared.length).toBeGreaterThan(10);
    for (const { foot, meshes } of shared) {
      // The corners on the edge of the ledge, at this end of a stretch.
      const [one = [], two = []] = [...meshes].map((mesh) =>
        points(mesh).filter(([x, y, z]) => {
          const away = Math.hypot(x - foot[0], z - foot[2]);
          return (
            Math.abs(y - foot[1] - LEDGE_M) < 0.001 && away > LEDGE_DEEP_M - 0.05 && away < 1.2
          );
        }),
      );
      const same = one.some((p) =>
        two.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.002),
      );
      expect(same, foot.join()).toBe(true);
    }
  });

  test("is not there before a trench is finished", async () => {
    const { sim, field } = await simulate(
      { size_m: 96 },
      { units: [{ player: 0, kind: "sappers", at_cm: [4800, 4400] }] },
    );
    const line_cm: Line = [
      [4300, 4830],
      [5300, 4830],
    ];
    sim.command(0, { dig: { units: [0], line_cm } });
    let [halfDug, finished] = [0, 0];
    for (let i = 0; i < 800 && finished === 0; i++) {
      sim.step(5);
      const patch = sim.terrain();
      if (!patch) continue;
      field.apply(patch);
      const list = stretches([buildChunk(field, 4)]);
      const cells = Array.from(field.surface).filter((kind) => kind === Surface.Trench).length;
      if (cells === 0) {
        expect(list).toEqual([]);
        if (field.dugAt(48, 48.3) > 0.5) halfDug++;
      } else if (cells >= 18) finished = metres(list);
    }
    expect(halfDug).toBeGreaterThan(3);
    expect(finished).toBeGreaterThan(18);
  });

  test("goes with the walls when a shell breaks them, and stays elsewhere", async () => {
    const { sim, field } = await simulate(straight);
    const near = (x: number) => {
      const mesh = buildChunk(field, 4);
      const list = stretches([mesh]).filter(({ a }) => Math.abs(a[0] - x) < 1.5);
      return [list.length, points(mesh).filter(([px]) => Math.abs(px - x) < 1.5).length];
    };
    const right = near(56);
    expect(near(40)[0]).toBeGreaterThan(4);
    for (let i = 0; i < 6; i++) explode(sim, 40, 48);
    field.apply(sim.terrain() ?? new ArrayBuffer(0));
    expect(near(40)).toEqual([0, 0]);
    expect(near(56)).toEqual(right);
  });

  test("has a low step every few metres, never one opposite another", async () => {
    const { field } = await simulate(straight);
    /** How far along the trench each is, on both sides of it. */
    const sides: [number[], number[]] = [[], []];
    for (const mesh of all(field)) {
      const [corners, { index }] = [points(mesh), mesh.timber];
      for (const stretch of stretches([mesh])) {
        // Without the ends, where the walls turn.
        if (stretch.a[0] < 12 || stretch.a[0] > 84) continue;
        // Only low steps have faces that reach across here.
        const line = LEDGE_DEEP_M + 0.15;
        for (let i = 0; i < index.length; i += 3) {
          const face = [0, 1, 2].map((k) => corners[index[i + k] ?? 0] ?? stretch.a);
          const seen = face.map((p) => ({ ...from(stretch, p), up: p[1] - stretch.a[1] }));
          if (seen.some(({ t, up }) => t < -0.3 || t > 1.3 || up < 0.2 || up > 0.6)) continue;
          if (seen.every(({ out }) => out > line) || seen.every(({ out }) => out < line)) continue;
          sides[stretch.normal[1] > 0 ? 0 : 1].push(...face.map(([x]) => x));
        }
      }
    }
    const [north, south] = sides;
    expect(north.length).toBeGreaterThan(20);
    expect(south.length).toBeGreaterThan(20);
    for (const x of north) {
      expect(Math.min(...south.map((other) => Math.abs(other - x)))).toBeGreaterThan(0.8);
    }
    const every = [...north, ...south].sort((a, b) => a - b);
    const gaps = every.slice(1).map((x, i) => x - (every[i] ?? 0));
    expect(Math.max(...gaps)).toBeLessThan(4);
  });
});

test("every face of the wood is lit from the side that it is seen from", async () => {
  const { field } = await simulate(awkward);
  for (const { timber } of all(field)) {
    const { position, normal, index } = timber;
    const at = (list: Float32Array, i: number) =>
      [0, 1, 2].map((k) => list[(index[i] ?? 0) * 3 + k] ?? Number.NaN) as Point;
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [at(position, i), at(position, i + 1), at(position, i + 2)];
      const [u, v] = [b, c].map((p) => p.map((value, k) => value - (a[k] ?? 0))) as [Point, Point];
      const face = [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
      ];
      const area = Math.hypot(...face);
      if (area < 1e-5) continue;
      const shading = [0, 1, 2].map((k) =>
        at(normal, i + k).reduce((sum, n, axis) => sum + (n * (face[axis] ?? 0)) / area, 0),
      );
      expect(Math.min(...shading)).toBeGreaterThan(0.2);
    }
  }
});
