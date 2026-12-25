import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { footprint } from "./footprint.ts";

function lensAt(position: [number, number, number], target: [number, number, number]) {
  const lens = new THREE.PerspectiveCamera(34, 16 / 9, 1, 900);
  lens.position.set(...position);
  lens.lookAt(...target);
  lens.updateMatrixWorld();
  return lens;
}

describe("footprint", () => {
  test("is what lies under the corners of the screen, clockwise from the top left", () => {
    const lens = lensAt([128, 60, 200], [128, 3, 150]);
    const out = new Float32Array(8);
    footprint(lens, 3, out);
    const corners = [0, 1, 2, 3].map((i) =>
      new THREE.Vector3(out[2 * i], 3, out[2 * i + 1]).project(lens),
    );
    const wanted = [
      [-1, 1],
      [1, 1],
      [1, -1],
      [-1, -1],
    ];
    corners.forEach(({ x, y }, i) => {
      expect(x).toBeCloseTo(wanted[i]?.[0] ?? 0, 3);
      expect(y).toBeCloseTo(wanted[i]?.[1] ?? 0, 3);
    });
  });

  test("ends far away where the camera sees the horizon", () => {
    const lens = lensAt([128, 10, 200], [128, 9, 150]);
    const out = new Float32Array(8);
    footprint(lens, 0, out);
    expect([...out].every(Number.isFinite)).toBe(true);
    // Straight ahead is north, and the lower corners are close by.
    expect(out[1]).toBeLessThan(-300);
    expect(out[5]).toBeGreaterThan(100);
  });
});
