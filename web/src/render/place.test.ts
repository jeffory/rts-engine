import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { around, incline, place, tilt, underfoot, uneven } from "./place.ts";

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

test("how high the ground is around someone counts from where they stand", () => {
  // On a ledge 1 m above the floor of the trench, looking west to its wall.
  const higher = around(TRENCH, -EAST, 10.4, 5, -0.6);
  expect(higher(0, 0.2)).toBeCloseTo(-1, 6);
  expect(higher(0, 0.5)).toBeCloseTo(0.6, 6);
  expect(around(TRENCH, -EAST, 10.4, 5)(0, 0.5)).toBeCloseTo(1.6, 6);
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

describe("something long that tilts", () => {
  const matrix = new THREE.Matrix4();

  test("goes up and down with what is ahead, even over a wall", () => {
    const up = incline(underfoot(HILL, EAST, 5, 5, 1), 0.9);
    expect(up.climb).toBeCloseTo(0.3, 5);
    expect(up.bank).toBeCloseTo(0, 5);
    expect(incline(underfoot(HILL, 0, 5, 5, 1), 0.9).bank).toBeCloseTo(0.3, 5);
    const step = (right: number, ahead: number) => (ahead > 0.5 || right > 0.5 ? -1.6 : 0);
    const down = incline(step, 0.9);
    expect(down.climb).toBeLessThan(-0.7);
    // Beside it, a wall does not count.
    expect(down.bank).toBe(0);
    // Not further than it could hold on.
    expect(incline((_right, ahead) => 5 * ahead, 0.9).climb).toBeLessThan(1.1);
  });

  test("points the way it is told to", () => {
    tilt(matrix, { climb: 0.5, bank: 0 }, EAST, 5, 2, 7);
    expect(new THREE.Vector3().setFromMatrixPosition(matrix).toArray()).toEqual([5, 2, 7]);
    const ahead = axes(matrix).back.negate();
    expect(ahead.x).toBeGreaterThan(0.8);
    expect(ahead.y / ahead.x).toBeCloseTo(0.5, 5);
    tilt(matrix, { climb: 0, bank: 0.2 }, EAST, 5, 2, 7);
    const { side } = axes(matrix);
    expect(side.z).toBeGreaterThan(0.9);
    expect(side.y / side.z).toBeCloseTo(0.2, 5);
  });

  test("finds only what is left of a slope that it lies along", () => {
    tilt(matrix, { climb: 0.3, bank: 0 }, EAST, 5, 1.5, 5);
    const flat = uneven(matrix, HILL);
    for (const [right, ahead] of [
      [0, 1],
      [0.6, -0.5],
    ] as const) {
      expect(Math.abs(flat(right, ahead))).toBeLessThan(0.001);
    }
    const bump = uneven(
      matrix,
      ground((x) => 0.3 * x + (x > 5.5 ? 0.2 : 0)),
    );
    expect(bump(0, 1)).toBeCloseTo(0.2, 1);
    // Nobody puts a foot at the bottom of a trench from up here.
    const pit = uneven(
      matrix,
      ground((x) => 0.3 * x - (x > 5.5 ? 1.6 : 0)),
    );
    expect(pit(0, 1)).toBeCloseTo(0, 6);
  });
});
