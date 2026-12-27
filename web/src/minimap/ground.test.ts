import { beforeAll, describe, expect, test } from "vitest";
import { type Area, Surface, TerrainField } from "../terrain/field.ts";
import { explode, simulate } from "../terrain/testing.ts";
import { Contours, paintGround } from "./ground.ts";

const all = ({ size }: TerrainField): Area => ({ x0: 0, z0: 0, x1: size, z1: size });

function paint(field: TerrainField): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(field.size * field.size * 4);
  const contours = new Contours();
  for (const area of contours.update(field, [])) paintGround(field, contours, area, pixels);
  return pixels;
}

/** How clear the mark on a cell is, 0 to 255. */
const clear = (pixels: Uint8ClampedArray, cell: number): number => pixels[cell * 4 + 3] ?? 0;

/** Bare soil whose height in centimetres is a function of the cell. */
function shaped(size: number, height: (x: number, z: number) => number): TerrainField {
  const field = new TerrainField();
  field.size = size;
  field.height = new Int16Array(size * size);
  field.surface = new Uint8Array(size * size);
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) field.height[field.index(x, z)] = height(x, z);
  }
  field.original = field.height.slice();
  return field;
}

describe("the ground on the minimap", () => {
  test("shows hills as rings, with a strong one every five metres", () => {
    // Twelve metres high, falling by half a metre on each.
    const hill = shaped(96, (x, z) => Math.max(0, 1200 - 50 * Math.hypot(x - 48, z - 48)));
    const pixels = paint(hill);
    // Ten metres up it is 4 cells from the top, five metres up 14.
    const along = Array.from({ length: 26 }, (_, i) => clear(pixels, hill.index(48 + i, 48)));
    const strong = along.flatMap((value, i) => (value > 170 ? [i] : []));
    expect(strong.some((i) => Math.abs(i - 14) <= 1)).toBe(true);
    expect(strong.every((i) => Math.abs(i - 14) <= 1 || Math.abs(i - 4) <= 1)).toBe(true);
    // Lighter ones between them, at 4.5, 3 and 1.5 metres, and gaps.
    for (const i of [18, 21]) {
      expect(Math.max(...along.slice(i - 1, i + 2))).toBeGreaterThan(60);
      expect(Math.max(...along.slice(i - 1, i + 2))).toBeLessThan(150);
    }
    expect(Math.min(...along.slice(15, 25))).toBeLessThan(15);
    // Every ring closes: it is the same on all four sides.
    for (const [x, z] of [
      [34, 48],
      [48, 34],
      [48, 62],
    ] as const) {
      const near = [-1, 0, 1].flatMap((d) => [
        clear(pixels, hill.index(x + d, z)),
        clear(pixels, hill.index(x, z + d)),
      ]);
      expect(Math.max(...near)).toBeGreaterThan(170);
    }
  });

  test("leaves level ground clear, at whatever height", () => {
    for (const height of [-400, 0, 500, 1200]) {
      const pixels = paint(shaped(32, (x) => height + (x % 2)));
      for (let i = 3; i < pixels.length; i += 4) expect(pixels[i]).toBeLessThan(8);
    }
  });

  let plain: TerrainField;
  let pixels: Uint8ClampedArray;
  beforeAll(async () => {
    const line = [
      [1000, 4800],
      [8600, 4800],
    ];
    const walls = [
      {
        line_cm: [
          [2000, 2050],
          [4000, 2050],
        ],
        height_cm: 300,
      },
    ];
    const made = await simulate({ size_m: 96, trenches: [line], walls });
    explode(made.sim, 70, 75, 5, 2);
    made.field.apply(made.sim.terrain() ?? new ArrayBuffer(0));
    plain = made.field;
    pixels = paint(plain);
  });

  test("shows trenches and walls strongly, and craters a little", () => {
    const at = (x: number, z: number) => clear(pixels, plain.index(x, z));
    expect(at(20, 80)).toBeLessThan(8);
    expect(plain.surface[plain.index(50, 48)]).toBe(Surface.Trench);
    expect(at(50, 48)).toBe(255);
    expect(plain.surface[plain.index(30, 20)]).toBe(Surface.Masonry);
    expect(at(30, 20)).toBeGreaterThan(220);
    expect(plain.surface[plain.index(70, 75)]).toBe(Surface.Scorched);
    expect(at(70, 75)).toBeGreaterThan(80);
    expect(at(70, 75)).toBeLessThan(180);
  });

  test("shows low walls less strongly than trenches, and no hill below them", async () => {
    const line = [
      [1000, 4850],
      [8000, 4850],
    ];
    const { field } = await simulate({ size_m: 96, low_walls: [line] });
    const map = paint(field);
    expect(clear(map, field.index(40, 48))).toBeGreaterThan(150);
    expect(clear(map, field.index(40, 48))).toBeLessThan(200);
    for (const z of [46, 47, 49, 50]) expect(clear(map, field.index(40, z))).toBe(0);
  });

  test("shows wire less strongly than low walls", async () => {
    const line = [
      [1000, 4800],
      [8000, 4800],
    ];
    const { field } = await simulate({ size_m: 96, wires: [line] });
    const map = paint(field);
    expect(clear(map, field.index(40, 48))).toBeGreaterThan(80);
    expect(clear(map, field.index(40, 48))).toBeLessThan(150);
    for (const z of [45, 46, 49, 50]) expect(clear(map, field.index(40, z))).toBe(0);
  });

  test("after a change only the cells in it are painted, and none is missed", async () => {
    const { sim, field } = await simulate({ base: "broken_ridge" });
    const contours = new Contours();
    const pixels = new Uint8ClampedArray(field.size * field.size * 4);
    const draw = (areas: readonly Area[]) => {
      let painted = 0;
      for (const area of contours.update(field, areas)) {
        paintGround(field, contours, area, pixels);
        painted += (area.x1 - area.x0) * (area.z1 - area.z0);
      }
      return painted;
    };
    expect(draw([])).toBe(field.size * field.size);
    explode(sim, 128, 130, 5, 2);
    const painted = draw(field.apply(sim.terrain() ?? new ArrayBuffer(0)));
    expect(pixels).toEqual(paint(field));
    expect(painted).toBeGreaterThan(50);
    expect(painted).toBeLessThan(1000);
  });

  test("another map of the same size is drawn anew", () => {
    const contours = new Contours();
    contours.update(
      shaped(64, () => 0),
      [],
    );
    const slope = shaped(64, (x) => 100 * x);
    // The simulation only says where it differs.
    const areas = [{ x0: 1, z0: 0, x1: 64, z1: 64 }];
    expect(contours.update(slope, areas)).toEqual([all(slope)]);
    expect(Math.max(...contours.clear)).toBeGreaterThan(0.6);
    expect(contours.update(slope, areas)).toBe(areas);
  });

  test("structures are left out, as they have marks of their own", async () => {
    const hut = { player: 0, kind: "hut", at_cm: [4800, 4800], towards_cm: [4800, 0] };
    const { field } = await simulate({ size_m: 96 }, { structures: [hut] });
    expect(field.surface[field.index(48, 48)]).toBe(Surface.Structure);
    const pixels = paint(field);
    for (let x = 0; x < 96; x++) {
      if (field.surface[field.index(x, 48)] === Surface.Spoil) continue;
      expect(clear(pixels, field.index(x, 48))).toBeLessThan(8);
    }
  });
});
