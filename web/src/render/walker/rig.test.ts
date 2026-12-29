import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { loadShapes } from "../testing.ts";
import {
  BONES,
  boneOf,
  ELBOW,
  LEG_BONES,
  MUZZLE,
  RING,
  ROOT,
  SOLES,
  TIP,
  WAYS,
  WRIST,
} from "./rig.ts";

let shapes: Map<string, THREE.BufferGeometry>;
beforeAll(async () => {
  shapes = await loadShapes("walker");
});

const boxOf = (name: string) => {
  const shape = shapes.get(name);
  if (!shape) throw new Error(`no ${name}`);
  shape.computeBoundingBox();
  const { min, max } = shape.boundingBox as THREE.Box3;
  return { min, max };
};

describe("the parts of the walker", () => {
  test("are one mesh for every bone, and cost no more than other machines", () => {
    const bones = [...shapes.keys()].map((name) => boneOf(name));
    expect([...bones].sort((a = 0, b = 0) => a - b)).toEqual(
      Array.from({ length: BONES }, (_, i) => i),
    );
    const all = [...shapes.values()].reduce((sum, { index }) => sum + (index?.count ?? 0) / 3, 0);
    expect(all).toBeGreaterThan(3500);
    expect(all).toBeLessThan(5000);
  });

  test("have a name that is known", () => {
    for (const name of ["", "thigh", "wheel 1", "hull 2", "leg 0"]) {
      expect(boneOf(name), name).toBeUndefined();
    }
  });

  test("meet at the joints", () => {
    const holds = (name: string, [x, y, z]: readonly number[], room = 0.12) => {
      const { min, max } = boxOf(name);
      for (const [v = 0, low, high] of [
        [x, min.x, max.x],
        [y, min.y, max.y],
        [z, min.z, max.z],
      ] as const) {
        expect(v, `${name} at ${[x, y, z]}`).toBeGreaterThan(low - room);
        expect(v, `${name} at ${[x, y, z]}`).toBeLessThan(high + room);
      }
    };
    holds("cab", RING, 0.4);
    holds("cab", ROOT);
    holds("boom", ROOT);
    holds("boom", ELBOW);
    holds("stick", ELBOW);
    holds("stick", WRIST);
    holds("hammer", WRIST);
    holds("hammer", TIP);
    holds("gun", MUZZLE);
    LEG_BONES.forEach(({ root, middle, end }, leg) => {
      holds("hull", root.toArray(), 0.25);
      holds(`thigh ${leg}`, root.toArray());
      holds(`thigh ${leg}`, middle.toArray());
      holds(`shin ${leg}`, middle.toArray());
      holds(`shin ${leg}`, end.toArray());
      holds(`foot ${leg}`, end.toArray());
    });
  });

  test("have a foot below each ankle, front left first", () => {
    SOLES.forEach(({ right, ahead }, leg) => {
      const { min, max } = boxOf(`foot ${leg}`);
      expect(min.y).toBeCloseTo(0.05, 1);
      expect((min.x + max.x) / 2).toBeCloseTo(right, 0);
      expect(-(min.z + max.z) / 2).toBeCloseTo(ahead, 0);
      expect(Math.sign(right)).toBe(leg % 2 === 0 ? -1 : 1);
      expect(Math.sign(ahead)).toBe(leg < 2 ? 1 : -1);
      expect(Math.atan2(right, ahead)).toBeCloseTo(WAYS[leg] ?? 0);
    });
  });
});
