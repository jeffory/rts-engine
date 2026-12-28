import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { reach, twoBones } from "./two-bones.ts";

const arm = twoBones(
  [
    [1, 3, 0],
    [1.2, 2, 0.4],
    [1.5, 1, 0],
  ],
  1,
);
const parent = new THREE.Matrix4();
const [upper, lower] = [new THREE.Matrix4(), new THREE.Matrix4()];
const spot = (matrix: THREE.Matrix4, of: THREE.Vector3) => of.clone().applyMatrix4(matrix);

describe("a limb of two bones", () => {
  test("stays as it is if its end does", () => {
    expect(reach(arm, parent, arm.end, arm.bow, upper, lower)).toBeCloseTo(0, 6);
    for (const bone of [upper, lower]) {
      expect(spot(bone, arm.middle).distanceTo(arm.middle)).toBeLessThan(1e-6);
    }
    expect(spot(lower, arm.end).distanceTo(arm.end)).toBeLessThan(1e-6);
  });

  test("bends in the middle so that its end gets there, and keeps its length", () => {
    const to = new THREE.Vector3(1.1, 1.8, -0.7);
    expect(reach(arm, parent, to, arm.bow, upper, lower)).toBeCloseTo(0, 6);
    expect(spot(lower, arm.end).distanceTo(to)).toBeLessThan(1e-6);
    expect(spot(upper, arm.middle).distanceTo(spot(lower, arm.middle))).toBeLessThan(1e-6);
    expect(spot(upper, arm.root).distanceTo(arm.root)).toBeLessThan(1e-6);
  });

  test("bulges the way it is told to", () => {
    const to = new THREE.Vector3(1, 1.5, 0);
    reach(arm, parent, to, new THREE.Vector3(1, 0, 0), upper, lower);
    expect(spot(upper, arm.middle).x).toBeGreaterThan(1.4);
    reach(arm, parent, to, new THREE.Vector3(0, 0, -1), upper, lower);
    expect(spot(upper, arm.middle).z).toBeLessThan(-0.4);
  });

  test("is straight if that is too far, and says by how much", () => {
    const to = new THREE.Vector3(1, -2, 0);
    const missed = reach(arm, parent, to, arm.bow, upper, lower);
    const [a, b] = arm.lengths;
    expect(missed).toBeCloseTo(5 - (a + b), 1);
    const end = spot(lower, arm.end);
    expect(end.x).toBeCloseTo(1, 1);
    expect(end.distanceTo(arm.root)).toBeCloseTo(a + b, 1);
  });

  test("goes along with what it hangs on", () => {
    const moved = new THREE.Matrix4().makeRotationY(0.5).setPosition(3, 1, 2);
    const to = spot(moved, arm.end);
    const bow = arm.bow.clone().transformDirection(moved);
    reach(arm, moved, to, bow, upper, lower);
    expect(spot(lower, arm.middle).distanceTo(spot(moved, arm.middle))).toBeLessThan(1e-6);
  });
});
