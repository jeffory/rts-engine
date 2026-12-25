import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { place, underfoot } from "./place.ts";

/** Ground whose height is a function of the place. */
const ground = (height: (x: number, z: number) => number) => ({
  heightAt: height,
  belowWreck: height,
});
/** Rises by 30 cm for every metre to the east. */
const HILL = ground((x) => 0.3 * x);
/** Level, with a trench 1.6 m deep to the east of 10. */
const TRENCH = ground((x) => (x > 10 ? -1.6 : 0));
const EAST = Math.PI / 2;

function axes(matrix: THREE.Matrix4) {
  const [side, up, back] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  matrix.extractBasis(side, up, back);
  return { side, up, back };
}

describe("placing something", () => {
  const matrix = new THREE.Matrix4();

  test("tilts it with the slope, as far as it follows that", () => {
    place(matrix, HILL, { footing: 1.4 }, EAST, 5, 0, 5);
    expect(-axes(matrix).back.y).toBeCloseTo(0.3 / Math.hypot(1, 0.3), 5);
    place(matrix, HILL, { footing: 1.4, share: 0.5 }, EAST, 5, 0, 5);
    expect(-axes(matrix).back.y).toBeCloseTo(0.15 / Math.hypot(1, 0.15), 5);
    place(matrix, HILL, { footing: 0 }, EAST, 5, 0.2, 5);
    expect(axes(matrix).up.y).toBeCloseTo(1, 6);
    expect(new THREE.Vector3().setFromMatrixPosition(matrix).toArray()).toEqual([5, 1.7, 5]);
  });

  test("next to a wall leaves it nearly level", () => {
    for (const heading of [0, EAST, 2.4]) {
      place(matrix, TRENCH, { footing: 0.8, wall: 0.6 }, heading, 9.9, 0, 5);
      expect(axes(matrix).up.y).toBeGreaterThan(0.99);
      expect(Math.abs(matrix.elements[13] ?? 9)).toBeLessThan(0.05);
    }
  });
});

describe("a foot", () => {
  test("goes up and down with the ground on both sides of someone", () => {
    const under = underfoot(HILL, 0, 5, 5, 1);
    expect(under(0.2, 0)).toBeCloseTo(0.06, 6);
    expect(under(0, 0.5)).toBeCloseTo(0, 6);
    expect(underfoot(HILL, EAST, 5, 5, 1)(0, 0.5)).toBeCloseTo(0.15, 6);
    expect(underfoot(HILL, EAST, 5, 5, 0.5)(0, 0.5)).toBeCloseTo(0.075, 6);
  });

  test("does not reach down into a trench", () => {
    expect(underfoot(TRENCH, EAST, 9.9, 5, 1)(0, 0.4)).toBe(0);
  });
});
