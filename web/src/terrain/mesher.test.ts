import { beforeAll, describe, expect, test } from "vitest";
import type { TerrainField } from "./field.ts";
import { buildChunk, type ChunkMesh, MESH_REACH } from "./mesher.ts";
import { hash } from "./noise.ts";
import { explode, simulate } from "./testing.ts";

/** The same numbers every run, from 0 to 1. */
function random(seed: number): () => number {
  let n = seed;
  return () => hash(n++, seed);
}

/** Trenches at awkward angles and junctions, craters on chunk borders, a wall. */
async function battlefield(): Promise<TerrainField> {
  const { sim, field } = await simulate({
    size_m: 96,
    hills: { seed: 5, height_cm: 300, scale_cm: 3000 },
    walls: [
      {
        line_cm: [
          [6050, 1050],
          [7850, 1050],
          [7850, 2050],
        ],
        height_cm: 300,
      },
    ],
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
    ],
  });
  for (const [x, z] of [
    [32, 32],
    [64, 40],
    [50, 64],
    [33, 60],
    [78, 12],
  ] as const) {
    explode(sim, x, z, 3.5, 1.4);
  }
  field.apply(sim.terrain() ?? new ArrayBuffer(0));
  return field;
}

let field: TerrainField;
let chunks: ChunkMesh[];
beforeAll(async () => {
  field = await battlefield();
  chunks = Array.from({ length: 9 }, (_, i) => buildChunk(field, i));
});

const vertex = (mesh: ChunkMesh, i: number) => [
  mesh.ground.position[i * 3] ?? Number.NaN,
  mesh.ground.position[i * 3 + 1] ?? Number.NaN,
  mesh.ground.position[i * 3 + 2] ?? Number.NaN,
];

/** Every triangle of every chunk, as three points. */
function* triangles(): Generator<number[][]> {
  for (const mesh of chunks) {
    const { index } = mesh.ground;
    for (let i = 0; i < index.length; i += 3) {
      yield [0, 1, 2].map((k) => vertex(mesh, index[i + k] ?? 0));
    }
  }
}

describe("the ground mesh", () => {
  test("has no holes, neither inside a chunk nor between chunks", () => {
    const uses = new Map<string, number>();
    for (const corners of triangles()) {
      const keys = corners.map((p) => p.join());
      for (let k = 0; k < 3; k++) {
        const [a, b] = [keys[k] ?? "", keys[(k + 1) % 3] ?? ""];
        if (a === b) continue;
        const edge = a < b ? `${a}|${b}` : `${b}|${a}`;
        uses.set(edge, (uses.get(edge) ?? 0) + 1);
      }
    }
    const onMapEdge = (edge: string) => {
      const [a, b] = edge.split("|").map((p) => p.split(",").map(Number));
      return [0, 2].some((axis) => a?.[axis] === b?.[axis] && [0, 96].includes(a?.[axis] ?? -1));
    };
    const open = [...uses].filter(([edge, count]) => count < 2 && !onMapEdge(edge));
    expect(open).toEqual([]);
  });

  test("covers the whole map exactly once when seen from above", () => {
    let area = 0;
    for (const [a = [], b = [], c = []] of triangles()) {
      const [ax = 0, , az = 0] = a;
      const [bx = 0, , bz = 0] = b;
      const [cx = 0, , cz = 0] = c;
      area += ((bz - az) * (cx - ax) - (bx - ax) * (cz - az)) / 2;
    }
    expect(area).toBeCloseTo(96 * 96, 0);
  });

  test("agrees with the height soldiers stand at", () => {
    let worst = 0;
    for (const mesh of chunks) {
      for (let i = 0; i < mesh.groundVertices; i++) {
        const [x = 0, y = 0, z = 0] = vertex(mesh, i);
        // Skip vertices at walls, where two heights are right.
        const around = [-0.6, 0.6].flatMap((dx) =>
          [-0.6, 0.6].map((dz) => field.heightAt(x + dx, z + dz)),
        );
        if (Math.max(...around) - Math.min(...around) > 0.6) continue;
        worst = Math.max(worst, Math.abs(field.heightAt(x, z) - y));
      }
    }
    expect(worst).toBeLessThan(0.3);
  });

  test("no cell folds over, on this field or on the shipped map", async () => {
    const shipped = (await simulate({ base: "broken_ridge" })).field;
    const everything = [...chunks, ...Array.from({ length: 64 }, (_, i) => buildChunk(shipped, i))];
    let folded = 0;
    for (const mesh of everything) {
      const { index } = mesh.ground;
      for (let i = 0; i < index.length; i += 3) {
        const corners = [0, 1, 2].map((k) => index[i + k] ?? 0);
        if (corners.some((v) => v >= mesh.groundVertices)) continue;
        const [[ax = 0, , az = 0], [bx = 0, , bz = 0], [cx = 0, , cz = 0]] = corners.map((v) =>
          vertex(mesh, v),
        ) as [number[], number[], number[]];
        if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) <= 0) folded++;
      }
    }
    expect(folded).toBe(0);
  });

  test("normals are unit length and never point down", () => {
    for (const { ground } of chunks) {
      for (let i = 0; i < ground.normal.length; i += 3) {
        const [x = 0, y = 0, z = 0] = ground.normal.subarray(i, i + 3);
        expect(Math.hypot(x, y, z)).toBeCloseTo(1, 3);
        expect(y).toBeGreaterThan(-0.3);
      }
    }
  });
});

describe("trench lining", () => {
  test("follows the trench and is missing where a shell broke it", async () => {
    const line = [
      [1000, 4800],
      [8600, 4800],
    ];
    const { sim, field } = await simulate({ size_m: 96, trenches: [line] });
    const planksNear = (x: number) => {
      const { position } = buildChunk(field, 4).timber;
      let count = 0;
      for (let i = 0; i < position.length; i += 3) {
        if (Math.abs((position[i] ?? 0) - x) < 1.5) count++;
      }
      return count;
    };
    const [left, right] = [planksNear(40), planksNear(56)];
    expect(left).toBeGreaterThan(0);
    expect(buildChunk(field, 0).timber.position.length).toBe(0);
    for (let i = 0; i < 6; i++) explode(sim, 40, 48);
    field.apply(sim.terrain() ?? new ArrayBuffer(0));
    expect(planksNear(40)).toBe(0);
    expect(planksNear(56)).toBe(right);
  });
});

test("grass grows only on grass", async () => {
  const { field } = await simulate({ base: "broken_ridge" });
  const { grass } = buildChunk(field, 45);
  expect(grass.length).toBeGreaterThan(0);
  expect(buildChunk((await simulate({ size_m: 64 })).field, 0).grass.length).toBe(0);
});

function sameMesh(a: ChunkMesh, b: ChunkMesh): boolean {
  const outputs = (m: ChunkMesh) => [
    ...Object.values(m.ground),
    ...Object.values(m.timber),
    m.grass,
    m.stones,
  ];
  const others = outputs(b);
  return outputs(a).every((list: ArrayLike<number>, i) => {
    const other: ArrayLike<number> = others[i] ?? [];
    if (list.length !== other.length) return false;
    for (let k = 0; k < list.length; k++) if (list[k] !== other[k]) return false;
    return true;
  });
}

/** The furthest from a chunk that changing one cell still alters its mesh. */
function measureReach(field: TerrainField, tries: number): number {
  const chunk = 4;
  const next = random(3);
  let before = buildChunk(field, chunk);
  let furthest = 0;
  for (let i = 0; i < tries; i++) {
    const distance = 4 + (i % 5);
    const along = 32 + Math.floor(next() * 32);
    const [x, z] = i % 2 ? [32 - distance, along] : [along, 63 + distance];
    field.height[field.index(x, z)] = Math.floor(next() * 5) * 90;
    const after = buildChunk(field, chunk);
    if (!sameMesh(before, after)) furthest = Math.max(furthest, distance);
    before = after;
  }
  return furthest;
}

test("the rebuild reach is exactly how far a change can be felt", async () => {
  // Rough ground full of steps, where outline smoothing reaches furthest.
  const { field } = await simulate({ size_m: 96 });
  const next = random(8);
  for (let i = 0; i < field.height.length; i++) field.height[i] = Math.floor(next() * 5) * 90;
  expect(measureReach(field, 150)).toBe(MESH_REACH);
  // This builds 150 pieces of terrain one after another, about two seconds when nothing
  // else runs. The usual five are only there to stop a test that hangs, and are too few
  // on a slower computer beside all the other tests.
}, 20_000);
