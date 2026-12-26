import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import { sightsOn } from "./target-marks.ts";

const INSIDE = 16 << 24;

interface Someone {
  unit: number;
  x: number;
  z: number;
  /** Also how large they are, in metres. */
  kind?: number;
  inside?: boolean;
}

function sights(all: Someone[], targets: number[]) {
  const frame = {
    count: all.length,
    unitIds: Int32Array.from(all, ({ unit }) => unit),
    packed: Int32Array.from(all, ({ kind = 0, inside }) => kind | (inside ? INSIDE : 0)),
    x: Float32Array.from(all, ({ x }) => x),
    z: Float32Array.from(all, ({ z }) => z),
  };
  return sightsOn(frame as unknown as Frame, new Set(targets), (kind) => kind);
}

describe("the sights on those who are attacked", () => {
  const squad = [-3, -1, 1, 3].map((off) => ({ unit: 7, x: 50 + off, z: 40 }));

  test("have the whole unit inside, and nobody else counts", () => {
    const all = [{ unit: 2, x: 0, z: 0 }, ...squad, { unit: 9, x: 90, z: 90 }];
    const [[unit, sight] = [], ...others] = sights(all, [7]);
    expect(others).toEqual([]);
    expect(unit).toBe(7);
    expect(sight).toMatchObject({ x: 50, z: 40, inside: false });
    expect(sight?.radius).toBeGreaterThan(4);
    expect(sight?.radius).toBeLessThan(6);
  });

  test("lie evenly round two groups of different sizes", () => {
    const all = [0, 1, 2, 3, 4, 8].map((x) => ({ unit: 1, x, z: 5 }));
    expect(sights(all, [1]).get(1)).toMatchObject({ x: 4, z: 5 });
  });

  test("are drawn round the hull of a vehicle", () => {
    const small = sights([{ unit: 1, x: 5, z: 5 }], [1]).get(1);
    const large = sights([{ unit: 1, x: 5, z: 5, kind: 2 }], [1]).get(1);
    expect(large?.radius).toBeGreaterThan(3);
    expect(large?.radius).toBeGreaterThan(small?.radius ?? 9);
  });

  test("stay with the others when somebody strays", () => {
    const sight = sights([...squad, { unit: 7, x: 120, z: 40 }], [7]).get(7);
    expect(sight?.x).toBe(50);
    expect(sight?.radius).toBeLessThan(6);
  });

  test("say who is inside a structure, and leave out the dead", () => {
    const inside = squad.map((one) => ({ ...one, inside: true }));
    const all = sights(inside, [7, 8]);
    expect([...all.keys()]).toEqual([7]);
    expect(all.get(7)?.inside).toBe(true);
  });
});
