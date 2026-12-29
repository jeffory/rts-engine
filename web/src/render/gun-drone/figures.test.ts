import * as THREE from "three";
import { beforeAll, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { TerrainField } from "../../terrain/field.ts";
import { FLIES_M } from "../aloft.ts";
import { loadShapes } from "../testing.ts";
import { joined } from "../vehicle/machines.ts";
import { GunDroneFigures } from "./figures.ts";
import { boneOf, MUZZLES } from "./rig.ts";

const PAINT = { paintFrom: 9, paintWidth: 0, brightness: 1 };
const height = (x: number) => 0.5 * x;
const ground = { heightAt: height, belowWreck: height } as unknown as TerrainField;

let geometry: THREE.BufferGeometry;
beforeAll(async () => {
  geometry = joined(boneOf, await loadShapes("gun_drone"));
});

test("a gun drone hangs level over a slope, and the blur of its blades goes with it", () => {
  const figures = new GunDroneFigures("gun_drone", geometry, null, PAINT, 4);
  const [blur] = figures.mesh.children as [THREE.InstancedMesh];
  for (const [i, x] of [10, 20].entries()) {
    const pose = figures.cast(i).pose();
    const standing = { x, z: 5, above: 0, heading: 1 };
    expect(figures.show(standing, pose, ground, new THREE.Color())).toBe(i);
    const matrix = new THREE.Matrix4();
    figures.mesh.getMatrixAt(i, matrix);
    expect(new THREE.Vector3().setFromMatrixColumn(matrix, 1).y).toBeCloseTo(1);
    expect(matrix.elements[13]).toBeCloseTo(height(x));
    expect(Math.abs(figures.height(pose) - FLIES_M)).toBeLessThan(0.4);
  }
  figures.upload();
  expect(blur.count).toBe(2);
  // All that moves it is the same, so nothing has to be sent twice.
  expect(blur.instanceMatrix).toBe(figures.mesh.instanceMatrix);
  figures.mesh.count = 0;
  figures.upload();
  expect(blur.count).toBe(0);
});

test("shots come out of the gun that fires, first the one and then the other", () => {
  const figures = new GunDroneFigures("gun_drone", geometry, null, PAINT, 1);
  const one = figures.cast(0);
  const around = { heading: 0, aim: 0, suppressed: false, pinned: false, working: false };
  const calm = { ...around, dugIn: false, gun: Gun.packed, gunUp: 0, rests: false };
  const sides = [0, 1, 2, 3].map(() => {
    one.fire(0, undefined, 30);
    one.advance(0, { ...calm, ground: () => 0 }, 1 / 60);
    figures.mesh.count = 0;
    const standing = { x: 10, z: 5, above: 0, heading: 0 };
    figures.show(standing, one.pose(), ground, new THREE.Color());
    const { x, y, z } = figures.muzzle(0, one.barrel);
    expect(Math.abs(y - height(10) - FLIES_M)).toBeLessThan(0.6);
    expect(z).toBeLessThan(4.3);
    expect(Math.abs(Math.abs(x - 10) - (MUZZLES[1][0] ?? 0))).toBeLessThan(0.2);
    return Math.sign(x - 10);
  });
  expect(sides).toEqual([1, -1, 1, -1]);
});
