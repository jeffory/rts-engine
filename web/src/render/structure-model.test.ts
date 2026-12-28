import * as THREE from "three";
import { describe, expect, test } from "vitest";
import type { Opening, StructureKind } from "../sim/module.ts";
import { structureModel } from "./structure-model.ts";

const HOUSE: StructureKind = {
  name: "house",
  about: "",
  may_build: true,
  only_in_matches: false,
  build_s: 20,
  width_cm: 800,
  depth_cm: 600,
  height_cm: 210,
  port_height_cm: 120,
  port_arc_deg: 90,
  ports: [[0, 375, 0, 1]],
  door: [0, -400, 0, -1],
};
/** How high above the floor: over the bags outside, and below a slit. */
const WAIST_M = 0.75;

/** Over somebody's head in the door, where the timber above it is. */
const LINTEL_M = 1.8;

/** How far behind the outside of a wall something is that goes straight at the house. */
function stopsAt(
  door: Opening | null,
  [right, front, facesRight, facesFront]: Opening,
  height = WAIST_M,
): number {
  const { solid } = structureModel({ ...HOUSE, door });
  const mesh = new THREE.Mesh(solid.geometry, new THREE.MeshBasicMaterial());
  // The front is towards -z.
  const from = new THREE.Vector3(right / 100, height, -front / 100);
  const way = new THREE.Vector3(-facesRight, 0, facesFront);
  from.addScaledVector(way, -5);
  const [hit] = new THREE.Raycaster(from, way).intersectObject(mesh);
  const outside = facesRight ? HOUSE.width_cm / 200 : HOUSE.depth_cm / 200;
  const reached = facesRight ? Math.abs(hit?.point.x ?? 0) : Math.abs(hit?.point.z ?? 0);
  return outside - reached;
}

/** How high the earth is that lies against a wall there. */
function earthAt(door: Opening | null, x: number, z: number): number {
  const { earth } = structureModel({ ...HOUSE, door });
  const mesh = new THREE.Mesh(earth.geometry, new THREE.MeshBasicMaterial());
  const from = new THREE.Vector3(x, 1, z);
  const [hit] = new THREE.Raycaster(from, new THREE.Vector3(0, -1, 0)).intersectObject(mesh);
  return hit?.point.y ?? Number.NEGATIVE_INFINITY;
}

describe("the door of a structure", () => {
  const back: Opening = [0, -400, 0, -1];
  const right: Opening = [500, 120, 1, 0];
  const left: Opening = [-500, -150, -1, 0];

  test("is where the data says, on any wall", () => {
    // Inside it is dark, a little behind the walls.
    for (const door of [back, right, left]) expect(stopsAt(door, door)).toBeGreaterThan(0);
  });

  test("is nowhere else", () => {
    for (const door of [right, left]) expect(stopsAt(door, back)).toBeLessThan(0);
    for (const door of [back, left]) expect(stopsAt(door, right)).toBeLessThan(0);
    expect(stopsAt(right, [500, -120, 1, 0])).toBeLessThan(0);
  });

  test("is missing if nobody can go in, and nothing is left out for it", () => {
    for (const wall of [back, right, left]) expect(stopsAt(null, wall)).toBeLessThan(0);
    const [front, behind] = [-3.4, 3.4];
    expect(earthAt(back, 0, behind)).toBeLessThan(earthAt(back, 0, front) - 0.1);
    expect(earthAt(null, 0, behind)).toBeCloseTo(earthAt(back, 2.5, behind), 1);
    expect(earthAt(null, 0, front)).toBeCloseTo(earthAt(back, 0, front), 5);
  });

  test("has its timber around it, and not in the middle of the wall", () => {
    // It stands out from the logs of the wall.
    const beside: Opening = [500, -120, 1, 0];
    expect(stopsAt(right, right, LINTEL_M)).toBeLessThan(stopsAt(right, beside, LINTEL_M) - 0.05);
    const middle: Opening = [500, 0, 1, 0];
    expect(stopsAt(right, middle, LINTEL_M)).toBeGreaterThan(
      stopsAt(right, right, LINTEL_M) + 0.05,
    );
  });
});
