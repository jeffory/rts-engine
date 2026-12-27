import type * as THREE from "three";
import { expect, test } from "vitest";
import type { ThrowPlan } from "../sim/throws.ts";
import { TerrainField } from "../terrain/field.ts";
import { shadowOf, ThrowMarks } from "./throw-marks.ts";

/** Flat ground with marks on it. */
function field() {
  const ground = new TerrainField();
  const cells = 64 * 64;
  Object.assign(ground, {
    size: 64,
    height: new Int16Array(cells),
    surface: new Uint8Array(cells),
  });
  const marks = new ThrowMarks(ground);
  return { marks, lines: marks.object.children[0] as THREE.InstancedMesh };
}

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
  const { marks, lines } = field();
  const plan = (x: number): ThrowPlan => ({
    ...{ unit: 1, ready: "ready", waits: 0, from: { x: 30, z: 50 }, reach: 25 },
    places: [{ x, z: 30, wide: 5 }],
  });
  const [first, enemies] = [plan(30), [{ x: 30, z: 10 }]];
  const laid = () => [lines.count, lines.instanceMatrix.version];

  marks.show("smoke", first, enemies);
  const [count = 0, version = 0] = laid();
  expect(count).toBeGreaterThan(50);
  marks.show("smoke", first, enemies);
  expect(laid()).toEqual([count, version]);
  marks.show("smoke", first, []);
  const without = laid();
  expect(without[0], "nobody is there for whom it hides anything").toBeLessThan(count);
  marks.show("smoke", plan(34), []);
  expect(lines.instanceMatrix.version).toBeGreaterThan(without[1] ?? 0);
  marks.show("smoke", undefined, []);
  expect(lines.count).toBe(0);
});

test("a grenade has a ring as wide as its blast, and a line from whoever throws it", () => {
  const { marks, lines } = field();
  const at = { x: 30, z: 30, wide: 3 };
  const from = { x: 30, z: 50 };
  const plan = { unit: 1, ready: "ready", waits: 0, from, reach: 25, places: [at] } as const;
  const count = (ready: ThrowPlan["ready"]) => {
    marks.show("grenade", { ...plan, ready, places: [at] }, []);
    return lines.count;
  };
  const [ready, refused] = [count("ready"), count("own-side")];
  expect(refused).toBeGreaterThan(40);
  expect(ready - refused, "every 1.8 metres of the way").toBe(9);
});
