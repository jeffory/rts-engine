import { expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import { mountOf } from "./riding.ts";

const KINDS = [
  { clings: true, radius_cm: 50 },
  { movement: "tracks", radius_cm: 200 },
  { movement: "foot", radius_cm: 35 },
  { movement: "hover", radius_cm: 200 },
] as unknown as UnitKind[];

/** Those of a frame: kind, owner and place. */
const frame = (...all: [kind: number, owner: number, x: number, z: number][]): Frame =>
  ({
    count: all.length,
    packed: all.map(([kind, owner]) => kind | (owner << 16)),
    x: all.map(([, , x]) => x),
    z: all.map(([, , , z]) => z),
  }) as unknown as Frame;

test("whoever is over an enemy machine is on its back", () => {
  const on = frame([0, 1, 10.7, 9], [2, 0, 10, 10], [1, 0, 10, 10]);
  expect(mountOf(on, KINDS, 0)).toBe(2);
});

test("whoever only stands beside it is not, and neither is anybody else", () => {
  expect(mountOf(frame([0, 1, 12.4, 10], [1, 0, 10, 10]), KINDS, 0)).toBeUndefined();
  expect(mountOf(frame([0, 1, 10.5, 10], [1, 1, 10, 10]), KINDS, 0)).toBeUndefined();
  expect(mountOf(frame([0, 1, 10.5, 10], [2, 0, 10, 10]), KINDS, 0)).toBeUndefined();
  expect(mountOf(frame([2, 1, 10.5, 10], [1, 0, 10, 10]), KINDS, 0)).toBeUndefined();
  expect(mountOf(frame([0, 1, 10.5, 10], [3, 0, 10, 10]), KINDS, 0)).toBeUndefined();
});
