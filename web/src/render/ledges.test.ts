import { beforeAll, describe, expect, test } from "vitest";
import type { TerrainField } from "../terrain/field.ts";
import { buildChunk } from "../terrain/mesher.ts";
import { simulate } from "../terrain/testing.ts";
import { Ledges } from "./ledges.ts";

let field: TerrainField;
beforeAll(async () => {
  ({ field } = await simulate({
    size_m: 96,
    trenches: [
      [
        [1000, 4830],
        [8600, 4830],
      ],
    ],
  }));
});

const whole = (): Ledges => {
  const ledges = new Ledges();
  for (let i = 0; i < 9; i++) ledges.replace(i, buildChunk(field, i).ledge);
  return ledges;
};

describe("the ledges around someone", () => {
  test("are those on both sides of the trench they are in", () => {
    const feet = whole().near(40.4, 48);
    const [north, south] = [1, -1].map((side) => {
      const wall = feet.filter(({ outZ }) => outZ * side > 0.8);
      return wall.reduce((best, foot) => (foot.away < best.away ? foot : best));
    });
    expect(north?.z).toBeCloseTo(47.1, 0);
    expect(south?.z).toBeCloseTo(48.9, 0);
    for (const foot of [north, south]) {
      expect(foot?.x).toBeCloseTo(40.4, 1);
      expect(foot?.y).toBeCloseTo(-1.6, 0);
      expect(foot?.away).toBeCloseTo(0.9, 0);
    }
  });

  test("are a metre high along both walls, and nowhere else", () => {
    const ledges = whole();
    for (const z of [47.3, 48.7]) expect(ledges.topAt(40.4, z), `${z}`).toBeCloseTo(-0.6, 0);
    for (const z of [46.5, 48, 49.6, 60]) expect(ledges.topAt(40.4, z), `${z}`).toBeUndefined();
  });

  test("are none far from any trench", () => {
    expect(whole().near(40, 60)).toHaveLength(0);
    expect(new Ledges().near(40, 48)).toHaveLength(0);
  });

  test("go when their chunk comes without them, and those next to it stay", () => {
    const ledges = whole();
    const { version } = ledges;
    const [border, beyond] = [ledges.near(31.9, 48).length, ledges.near(28, 48).length];
    ledges.replace(4, new Float32Array(0));
    expect(ledges.version).toBeGreaterThan(version);
    expect(ledges.near(40, 48)).toHaveLength(0);
    expect(ledges.near(28, 48)).toHaveLength(beyond);
    expect(ledges.near(31.9, 48).length).toBeLessThan(border);
    expect(ledges.near(31.9, 48).length).toBeGreaterThan(0);
  });
});
