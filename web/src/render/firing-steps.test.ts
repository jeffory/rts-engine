import * as THREE from "three";
import { expect, test } from "vitest";
import { FiringSteps } from "./firing-steps.ts";

/** The space that a step takes up in the world. */
function boxOf(steps: FiringSteps, index: number): THREE.Box3 {
  const matrix = new THREE.Matrix4();
  steps.mesh.getMatrixAt(index, matrix);
  steps.mesh.geometry.computeBoundingBox();
  return (steps.mesh.geometry.boundingBox as THREE.Box3).clone().applyMatrix4(matrix);
}

test("a step stands on the ground in front of the wall and is as high as asked for", () => {
  const steps = new FiringSteps(new THREE.MeshStandardMaterial());
  steps.start();
  // One with the wall in the north, and one with it in the east.
  steps.add(10, 2, 20, 0, 1.4);
  steps.add(10, 2, 20, Math.PI / 2, 0.3);
  steps.finish();
  expect(steps.mesh.count).toBe(2);
  const [north, east] = [boxOf(steps, 0), boxOf(steps, 1)];
  expect(north.min.y).toBeCloseTo(2);
  expect(north.max.y).toBeCloseTo(3.4);
  expect(north.min.z).toBeCloseTo(20, 1);
  expect(north.max.z).toBeCloseTo(21, 1);
  expect(east.max.y).toBeCloseTo(2.3);
  expect(east.max.x).toBeCloseTo(10, 1);
  expect(east.min.x).toBeCloseTo(9, 1);
});

test("there is none if none is needed", () => {
  const steps = new FiringSteps(new THREE.MeshStandardMaterial());
  steps.start();
  steps.add(10, 2, 20, 0, 0);
  expect(steps.mesh.count).toBe(0);
});
