import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import { BODY, BONES, FOOT, giveJoints, HOMES, LEG_PARTS, LEGS, SAC } from "./rig.ts";

let geometry: THREE.BufferGeometry;
beforeAll(async () => {
  geometry = await loadGeometry("brood_carrier");
  giveJoints(geometry);
});

type Point = { x: number; y: number; z: number };

function carriersOf(where: (point: Point) => boolean, least = 0.02): Set<number>[] {
  const at = geometry.getAttribute("position");
  return bonesOf(geometry, least).filter((_, i) =>
    where({ x: at.getX(i), y: at.getY(i), z: at.getZ(i) }),
  );
}

describe("the joints of the brood carrier", () => {
  test("carry every point of the surface completely", () => {
    const shares = geometry.getAttribute("boneShares");
    for (let i = 0; i < shares.count; i++) {
      const sum = [0, 1, 2, 3].reduce((total, k) => total + shares.getComponent(i, k), 0);
      expect(sum, `point ${i}`).toBeCloseTo(1, 5);
    }
    const used = new Set(bonesOf(geometry, 0.5).flatMap((bones) => [...bones]));
    expect(used.size).toBe(BONES);
  });

  test("give each foot to its own leg, below where that belongs", () => {
    HOMES.forEach(({ right, ahead }, leg) => {
      const near = ({ x, y, z }: Point) => y < 0.2 && Math.hypot(x - right, z + ahead) < 0.5;
      const foot = carriersOf(near);
      expect(foot.length).toBeGreaterThan(10);
      for (const bones of foot) expect([...bones]).toEqual([LEGS + LEG_PARTS * leg + FOOT]);
    });
  });

  test("leave the sac to its own bone, and the belly to the body", () => {
    const sac = carriersOf(({ y }) => y > 2.85);
    expect(sac.length).toBeGreaterThan(100);
    for (const bones of sac) expect([...bones]).toEqual([SAC]);
    const belly = carriersOf(({ x, y }) => y < 1.5 && Math.abs(x) < 0.4);
    expect(belly.length).toBeGreaterThan(5);
    for (const bones of belly) expect([...bones]).toEqual([BODY]);
  });

  test("leave no surface between two legs", () => {
    const legs = bonesOf(geometry, 0.3).map(
      (bones) =>
        new Set([...bones].filter((b) => b >= LEGS).map((b) => Math.floor((b - LEGS) / LEG_PARTS))),
    );
    const faces = Array.from(geometry.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).flatMap((i) => [...(legs[i] ?? [])]));
      expect(joined.size, `triangle ${t / 3}`).toBeLessThan(2);
    }
  });
});
