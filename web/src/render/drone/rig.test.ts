import * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import { BODY, BONES, FOOT, giveParts, HIP, HOMES, LEGS, LID, SHIN } from "./rig.ts";

let geometry: THREE.BufferGeometry;
beforeAll(async () => {
  geometry = await loadGeometry("ammo_drone");
  giveParts(geometry);
});

/** The space that everything takes up that a bone carries. */
function boxOf(bone: number): THREE.Box3 {
  const box = new THREE.Box3();
  const at = geometry.getAttribute("position");
  bonesOf(geometry, 0.01).forEach((bones, i) => {
    if (bones.has(bone)) box.expandByPoint(new THREE.Vector3().fromBufferAttribute(at, i));
  });
  return box;
}

describe("the parts of the drone", () => {
  test("are stiff: one bone carries each point", () => {
    for (const bones of bonesOf(geometry, 0.01)) expect(bones.size).toBe(1);
    const used = new Set(bonesOf(geometry, 1).flatMap((bones) => [...bones]));
    expect([...used].sort((a, b) => a - b)).toEqual(Array.from({ length: BONES }, (_, i) => i));
  });

  test("are four legs around the middle, each with a hip, a shin and a foot", () => {
    HOMES.forEach(({ right, ahead }, leg) => {
      const [hip, shin, foot] = [HIP, SHIN, FOOT].map((part) => boxOf(LEGS + 3 * leg + part));
      if (!hip || !shin || !foot) throw new Error("no leg");
      const middle = foot.getCenter(new THREE.Vector3());
      expect(middle.x).toBeCloseTo(right, 1);
      expect(-middle.z).toBeCloseTo(ahead, 1);
      expect(foot.min.y).toBeCloseTo(0, 2);
      expect(foot.max.y).toBeLessThan(shin.max.y);
      expect(shin.max.y).toBeLessThan(hip.max.y);
      // Without a gap, also when the leg gets longer.
      expect(shin.min.y).toBeLessThan(foot.max.y);
      expect(hip.min.y).toBeLessThan(shin.min.y + 0.03);
    });
    for (const way of ["right", "ahead"] as const) {
      expect(HOMES.reduce((sum, home) => sum + home[way], 0)).toBeCloseTo(0, 5);
    }
  });

  test("are a chest with half of its lid loose", () => {
    const [chest, lid] = [boxOf(BODY), boxOf(LID)];
    expect(lid.min.y).toBeGreaterThan(0.8);
    expect(lid.min.x).toBeGreaterThan(-0.01);
    expect(chest.min.y).toBeGreaterThan(0.2);
    expect(chest.max.x - chest.min.x).toBeGreaterThan(0.75);
  });
});
