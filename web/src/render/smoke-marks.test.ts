import type * as THREE from "three";
import { expect, test } from "vitest";
import type { SmokePlan } from "../sim/smoke.ts";
import { TerrainField } from "../terrain/field.ts";
import { SmokeMarks, shadowOf } from "./smoke-marks.ts";

const degrees = (radians: number) => Math.round((radians * 180) / Math.PI);

test("what smoke hides lies between the outermost looks past it", () => {
  const [left, right] = shadowOf([{ x: 0, z: -10, wide: 5 }], { x: 0, z: 0 });
  // One can still look through a metre and a half of its rim.
  expect([degrees(left?.turn ?? 0), degrees(right?.turn ?? 0)]).toEqual([-28, 28]);
  // It begins where such a look touches the cloud.
  expect(left?.from).toBeCloseTo(Math.sqrt(75));
});

test("several clouds hide what is behind any of them, all round the compass", () => {
  // South, where a turn goes over from 180 to -180 degrees.
  const clouds = [-6, 0, 6].map((x) => ({ x, z: 20, wide: 5 }));
  const [left, right] = shadowOf(clouds, { x: 0, z: 0 });
  const wide = (right?.turn ?? 0) - (left?.turn ?? 0);
  expect(degrees(wide)).toBeGreaterThan(55);
  expect(degrees(wide)).toBeLessThan(65);
});

test("the marks are laid again only when the plan or the enemies are others", () => {
  const ground = new TerrainField();
  const cells = 64 * 64;
  Object.assign(ground, {
    size: 64,
    height: new Int16Array(cells),
    surface: new Uint8Array(cells),
  });
  const marks = new SmokeMarks(ground);
  const lines = marks.object.children[0] as THREE.InstancedMesh;
  const plan = (x: number): SmokePlan => ({
    ...{ unit: 1, laying: "ready", waits: 0, from: { x: 30, z: 50 }, reach: 25 },
    clouds: [{ x, z: 30, wide: 5 }],
  });
  const [first, enemies] = [plan(30), [{ x: 30, z: 10 }]];
  const laid = () => [lines.count, lines.instanceMatrix.version];

  marks.show(first, enemies);
  const [count = 0, version = 0] = laid();
  expect(count).toBeGreaterThan(50);
  marks.show(first, enemies);
  expect(laid()).toEqual([count, version]);
  marks.show(first, []);
  const without = laid();
  expect(without[0], "nobody is there for whom it hides anything").toBeLessThan(count);
  marks.show(plan(34), []);
  expect(lines.instanceMatrix.version).toBeGreaterThan(without[1] ?? 0);
  marks.show(undefined, []);
  expect(lines.count).toBe(0);
});
