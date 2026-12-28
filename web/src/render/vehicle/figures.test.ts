import * as THREE from "three";
import { expect, test } from "vitest";
import type { TerrainField } from "../../terrain/field.ts";
import { VehicleFigures } from "./figures.ts";
import { MACHINES } from "./machines.ts";

const PARKED = { turret: 0, recoil: 0, rolled: 0, curve: 0, swung: 0, up: 0 };
const EAST = Math.PI / 2;

/** How upright a scout car stands, from 0 to 1, on ground of that height. */
function upright(height: (x: number, z: number) => number, heading: number, x: number): number {
  const look = { footing: 1.2, paintFrom: 2.5, paintWidth: 0.7, brightness: 1 };
  const figures = new VehicleFigures("car", new THREE.BoxGeometry(2, 2, 4), null, look, 1);
  const ground = { heightAt: height, belowWreck: height } as unknown as TerrainField;
  figures.show({ x, z: 5, above: 0, heading }, PARKED, ground, new THREE.Color());
  const matrix = new THREE.Matrix4();
  figures.mesh.getMatrixAt(0, matrix);
  return new THREE.Vector3().setFromMatrixColumn(matrix, 1).normalize().y;
}

test("a scout car stays level beside the wall of a building, and follows a steep hill", () => {
  const wall = (x: number) => (x > 10 ? 3.4 : 0);
  for (const heading of [0, EAST, 2.4]) expect(upright(wall, heading, 9.5)).toBeGreaterThan(0.99);
  // Climbing 60 cm for each metre.
  expect(upright((x) => 0.6 * x, EAST, 5)).toBeCloseTo(1 / Math.hypot(1, 0.6), 5);
});

test("a wreck does not freeze before its arm has come down", () => {
  const look = { footing: 2, paintFrom: 9, paintWidth: 0, brightness: 1, rig: MACHINES.roadheader };
  const figures = new VehicleFigures("roadheader", new THREE.BoxGeometry(), null, look, 1);
  const falls = figures.cast().die();
  const [soon, late] = [falls(figures.stillAfter), falls(60)];
  expect(late.arm).toBeGreaterThan((falls(0).arm ?? 0) + 0.2);
  expect(soon.arm).toBeCloseTo(late.arm ?? 0, 5);
});
