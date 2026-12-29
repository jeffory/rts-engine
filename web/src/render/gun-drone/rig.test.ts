import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { loadShapes } from "../testing.ts";
import { BLADE, BLUR, BONES, boneOf, JOINTS, MUZZLES, RING, TOUCHES } from "./rig.ts";

let shapes: Map<string, THREE.BufferGeometry>;
beforeAll(async () => {
  shapes = await loadShapes("gun_drone");
});

function pointsOf(name: string): readonly (readonly [number, number, number])[] {
  const at = shapes.get(name)?.getAttribute("position");
  if (!at) throw new Error(`no ${name}`);
  return Array.from({ length: at.count }, (_, i) => [at.getX(i), at.getY(i), at.getZ(i)] as const);
}
const everything = () => ["hull", "gun 0", "gun 1"].flatMap(pointsOf);

describe("the parts of the gun drone", () => {
  test("are one mesh for every bone, and cost half of what a walker does", () => {
    const bones = [...shapes.keys()].map((name) => boneOf(name));
    // The blur of the blades is not in the file.
    expect([...bones, BLUR].sort((a = 0, b = 0) => a - b)).toEqual(
      Array.from({ length: BONES }, (_, i) => i),
    );
    const all = [...shapes.values()].reduce((sum, { index }) => sum + (index?.count ?? 0) / 3, 0);
    expect(all).toBeGreaterThan(1500);
    expect(all).toBeLessThan(2800);
    for (const name of ["", "gun", "gun 2", "ring"]) expect(boneOf(name), name).toBeUndefined();
  });

  test("are the same on both sides", () => {
    const sorted = (name: string, side: number) =>
      pointsOf(name)
        .map(([x, y, z]) => [side * x, y, z].map((v) => v.toFixed(2)).join())
        .sort();
    expect(new Set(sorted("gun 0", -1))).toEqual(new Set(sorted("gun 1", 1)));
  });

  test("are around the middle of a ring that is round", () => {
    const out = everything().map(([x, y, z]) => ({ far: Math.hypot(x, z), y, z }));
    // What is further out than that is the nose and the guns.
    const rim = out.filter(({ far, y, z }) => far > 0.63 && z > -0.2 && y < 0.1);
    expect(rim.length).toBeGreaterThan(40);
    for (const { far } of rim) expect(far).toBeLessThan(RING + 0.005);
    expect(Math.max(...rim.map(({ far }) => far))).toBeCloseTo(RING, 2);
  });

  test("have their joints and muzzles where the guns are", () => {
    [0, 1].forEach((gun) => {
      const at = pointsOf(`gun ${gun}`);
      const [x, y, z] = MUZZLES[gun] ?? [0, 0, 0];
      expect(Math.min(...at.map(([, , z]) => z))).toBeCloseTo(z, 1);
      const [low, high] = [0, 1].map((axis) => [
        Math.min(...at.map((p) => p[axis] ?? 0)),
        Math.max(...at.map((p) => p[axis] ?? 0)),
      ]) as [number[], number[]];
      expect(x).toBeGreaterThan(low[0] ?? 9);
      expect(x).toBeLessThan(low[1] ?? 0);
      expect(y).toBeGreaterThan(high[0] ?? 9);
      expect(y).toBeLessThan(high[1] ?? 0);
      expect(JOINTS[gun]?.[1]).toBeCloseTo(high[0] ?? 9, 1);
      expect(Math.sign(x)).toBe(gun === 0 ? -1 : 1);
    });
  });

  test("have blades that turn clear of the ring, the body and the guns", () => {
    const blades = pointsOf("rotor");
    expect(Math.max(...blades.map(([x, , z]) => Math.hypot(x, z)))).toBeCloseTo(BLADE.long, 1);
    const swept = everything().filter(([x, y, z]) => {
      const far = Math.hypot(x, z);
      // The hub is in the middle of them.
      return far > 0.08 && far < BLADE.long && Math.abs(y - BLADE.high) < 0.012;
    });
    expect(swept).toEqual([]);
  });

  test("touch the ground with the points that stand for them, however they lie", () => {
    // In any direction the furthest of all points is hardly further than the furthest of the few.
    for (let turn = 0; turn < 12; turn++) {
      for (const up of [-1, -0.7, -0.3, 0, 0.3, 0.7, 1]) {
        const flat = Math.sqrt(1 - up * up);
        const [dx, dz] = [flat * Math.sin(turn / 1.91), flat * Math.cos(turn / 1.91)];
        const far = (all: readonly (readonly number[])[]) =>
          Math.max(...all.map(([x = 0, y = 0, z = 0]) => x * dx + y * up + z * dz));
        const [real, few] = [far(everything()), far(TOUCHES)];
        expect(Math.abs(real - few), `${turn} ${up}`).toBeLessThan(0.05);
      }
    }
  });
});
