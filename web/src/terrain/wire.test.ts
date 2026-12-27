import { beforeAll, describe, expect, test } from "vitest";
import { CHUNK, chunkArea, type TerrainField } from "./field.ts";
import { Surface } from "./surface.ts";
import { simulate } from "./testing.ts";
import { isWire, layWire, WIRE_LOOKS, type WireMesh } from "./wire.ts";

type Line = [number, number][];

interface Piece {
  look: string;
  x: number;
  y: number;
  z: number;
  /** Along it, from one end to the other. */
  way: readonly [x: number, y: number, z: number];
}

const pieces = (mesh: WireMesh): Piece[] =>
  WIRE_LOOKS.flatMap((look) => {
    const of = mesh[look];
    return Array.from({ length: of.length / 16 }, (_, i) => {
      const at = (k: number) => of[16 * i + k] ?? Number.NaN;
      return { look, x: at(12), y: at(13), z: at(14), way: [at(0), at(1), at(2)] as const };
    });
  });
const everywhere = ({ size }: TerrainField) => ({ x0: 0, z0: 0, x1: size, z1: size });
const lay = (field: TerrainField) => pieces(layWire(field, everywhere(field)));

const wired = (...wires: Line[]) => simulate({ size_m: 96, wires });

/** How far a point is from a line, in metres. */
function away([ax, az]: number[], [bx, bz]: number[], x: number, z: number): number {
  const [vx, vz] = [(bx ?? 0) - (ax ?? 0), (bz ?? 0) - (az ?? 0)];
  const [px, pz] = [x * 100 - (ax ?? 0), z * 100 - (az ?? 0)];
  return Math.abs(px * vz - pz * vx) / Math.hypot(vx, vz) / 100;
}

describe("wire", () => {
  const LINES: Line[] = [
    [
      [1000, 4000],
      [8000, 4000],
    ],
    [
      [1000, 4030],
      [8000, 4030],
    ],
    [
      [4000, 1000],
      [4000, 8000],
    ],
    [
      [1000, 2000],
      [8000, 5000],
    ],
    [
      [1000, 1000],
      [8000, 8000],
    ],
    [
      [2000, 8000],
      [4000, 1000],
    ],
  ];
  for (const line of LINES) {
    test(`has a piece for every metre and no gaps along ${JSON.stringify(line)}`, async () => {
      const { field } = await wired(line);
      const [from = [0, 0], to = [0, 0]] = line;
      const metres = Math.hypot(to[0] - from[0], to[1] - from[1]) / 100;
      const all = lay(field);
      expect(new Set(all.map(({ look }) => look))).toEqual(new Set(["whole"]));
      const covered = all.reduce((sum, { way: [x, , z] }) => sum + Math.hypot(x, z), 0);
      expect(covered).toBeGreaterThan(metres * 0.95);
      expect(covered).toBeLessThan(metres * 1.1 + 3);
      const [ux, uz] = [(to[0] - from[0]) / metres / 100, (to[1] - from[1]) / metres / 100];
      // Away from the ends every piece lies on the line and points along it.
      const along = ({ x, z }: Piece) => (x - from[0] / 100) * ux + (z - from[1] / 100) * uz;
      const inner = all.filter((it) => along(it) > 3 && along(it) < metres - 3);
      for (const { x, z, way } of inner) {
        expect(away(from, to, x, z)).toBeLessThan(0.55);
        const [wx, , wz] = way;
        expect(Math.abs(wx * ux + wz * uz) / Math.hypot(wx, wz)).toBeGreaterThan(0.9);
      }
      const places = inner.map(along).sort((a, b) => a - b);
      for (const [i, at] of places.slice(1).entries()) {
        expect(at - (places[i] ?? 0)).toBeLessThan(1.7);
      }
    });
  }

  test("follows a corner without piling up there", async () => {
    const { field } = await wired([
      [2000, 2000],
      [6000, 2000],
      [6000, 6000],
    ]);
    const all = lay(field);
    expect(all.length).toBeGreaterThan(76);
    expect(all.length).toBeLessThan(90);
  });

  let field: TerrainField;
  beforeAll(async () => {
    ({ field } = await wired([
      [1000, 4000],
      [8000, 4000],
    ]));
  });

  test("two chunks agree about who has which piece", () => {
    const chunks = (field.size / CHUNK) ** 2;
    const parts = Array.from({ length: chunks }, (_, chunk) =>
      pieces(layWire(field, chunkArea(chunk, field.size))),
    );
    const key = ({ x, z }: Piece) => `${x.toFixed(2)} ${z.toFixed(2)}`;
    expect(parts.flat().map(key).sort()).toEqual(lay(field).map(key).sort());
  });

  test("shows what has become of it", () => {
    const { size, surface } = field;
    const known = { size, surface: surface.slice(), heightAt: () => 0 };
    const put = (x: number, kind: number) => {
      for (const z of [39, 40]) known.surface[z * size + x] = kind;
    };
    put(20, Surface.Wire1);
    for (const x of [30, 31, 32]) put(x, Surface.FlatWire);
    for (const x of [50, 51]) put(x, Surface.Scorched);
    const all = pieces(layWire(known, { x0: 0, z0: 0, x1: size, z1: size }));
    const look = (x: number) => all.find((it) => Math.floor(it.x) === x)?.look;
    expect([20, 21].map(look)).toEqual(["begun", "whole"]);
    expect([29, 30, 31, 32, 33].map(look)).toEqual(["whole", "flat", "flat", "flat", "whole"]);
    expect([48, 49, 50, 51, 52, 53].map(look)).toEqual([
      "whole",
      "torn",
      undefined,
      undefined,
      "torn",
      "whole",
    ]);
  });

  test("lies on the ground, whatever its slope", async () => {
    const { field } = await simulate({
      size_m: 96,
      hills: { seed: 3, height_cm: 900, scale_cm: 2400 },
      wires: [
        [
          [1000, 2000],
          [8000, 6000],
        ],
      ],
    });
    let steepest = 0;
    for (const { x, y, z, way } of lay(field)) {
      expect(Math.abs(y - field.heightAt(x, z))).toBeLessThan(0.15);
      const [wx, wy, wz] = way;
      const end = field.heightAt(x + wx / 2, z + wz / 2) - field.heightAt(x - wx / 2, z - wz / 2);
      expect(Math.abs(wy - end)).toBeLessThan(0.01);
      steepest = Math.max(steepest, Math.abs(wy));
    }
    expect(steepest).toBeGreaterThan(0.15);
    expect(isWire(field.surface[field.index(45, 40)])).toBe(true);
  });
});
