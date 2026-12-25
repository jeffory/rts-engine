import { beforeAll, describe, expect, test } from "vitest";
import { type Area, Surface, TerrainField } from "../terrain/field.ts";
import { explode, simulate } from "../terrain/testing.ts";
import { grown, paintGround } from "./ground.ts";

const all = ({ size }: TerrainField): Area => ({ x0: 0, z0: 0, x1: size, z1: size });

function paint(field: TerrainField): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(field.size * field.size * 4);
  paintGround(field, all(field), pixels);
  return pixels;
}

/** How light a cell is, 0 to 255. */
function light(pixels: Uint8ClampedArray, cell: number): number {
  const [r = 0, g = 0, b = 0] = pixels.subarray(cell * 4, cell * 4 + 3);
  return 0.3 * r + 0.6 * g + 0.1 * b;
}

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
  test("is lit from the north-west, like a printed map", () => {
    // A hill in the middle, 6 m high and falling by 20 cm on each metre.
    const hill = shaped(64, (x, z) => Math.max(0, 600 - 20 * Math.hypot(x - 32, z - 32)));
    const pixels = paint(hill);
    const [lit, dark] = [hill.index(24, 24), hill.index(40, 40)];
    expect(hill.height[lit]).toBe(hill.height[dark]);
    expect(light(pixels, lit)).toBeGreaterThan(1.3 * light(pixels, dark));
  });

  test("is lighter the higher it lies", () => {
    const steps = [-400, 0, 400, 1200].map((height) => {
      const field = shaped(32, () => height);
      return light(paint(field), field.index(16, 16));
    });
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]).toBeGreaterThan(1.08 * (steps[i - 1] ?? 0));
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

  test("shows trenches and craters dark and walls light", () => {
    const at = (x: number, z: number) => light(pixels, plain.index(x, z));
    const soil = at(20, 80);
    expect(plain.surface[plain.index(50, 48)]).toBe(Surface.Trench);
    expect(at(50, 48)).toBeLessThan(0.5 * soil);
    expect(plain.surface[plain.index(70, 75)]).toBe(Surface.Scorched);
    expect(at(70, 75)).toBeLessThan(0.7 * soil);
    expect(plain.surface[plain.index(30, 20)]).toBe(Surface.Masonry);
    expect(at(30, 20)).toBeGreaterThan(1.3 * soil);
  });

  test("covers every cell", () => {
    for (let i = 3; i < pixels.length; i += 4) expect(pixels[i]).toBe(255);
  });

  test("after a change only the cells around it are painted, and none is missed", async () => {
    const { sim, field } = await simulate({ base: "broken_ridge" });
    const before = paint(field);
    explode(sim, 128, 130, 5, 2);
    const areas = field.apply(sim.terrain() ?? new ArrayBuffer(0));
    let painted = 0;
    for (const area of areas) {
      const wider = grown(area, field.size);
      paintGround(field, wider, before);
      painted += (wider.x1 - wider.x0) * (wider.z1 - wider.z0);
    }
    expect(before).toEqual(paint(field));
    expect(painted).toBeGreaterThan(50);
    expect(painted).toBeLessThan(1000);
  });

  test("does not grow over the edge of the map", () => {
    expect(grown({ x0: 0, z0: 10, x1: 96, z1: 12 }, 96)).toEqual({ x0: 0, z0: 9, x1: 96, z1: 13 });
  });

  test("the roof of a structure throws no light on the ground beside it", async () => {
    const hut = { player: 0, kind: "hut", at_cm: [4800, 4800], towards_cm: [4800, 0] };
    const { field } = await simulate({ size_m: 96 }, { structures: [hut] });
    expect(field.surface[field.index(48, 48)]).toBe(Surface.Structure);
    const pixels = paint(field);
    const beside = [...Array(96).keys()].filter(
      (x) => field.surface[field.index(x, 48)] === Surface.Soil,
    );
    const lights = new Set(beside.map((x) => light(pixels, field.index(x, 48))));
    expect(lights.size).toBe(1);
  });
});
