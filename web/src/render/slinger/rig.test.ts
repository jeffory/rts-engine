import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import {
  BODY,
  BONES,
  giveJoints,
  LANCE,
  LEG_BONES,
  LEGS,
  SEAT,
  SPIKE,
  TAIL,
  TAIL_BONES,
  TIP,
} from "./rig.ts";

let geometry: THREE.BufferGeometry;
beforeAll(async () => {
  geometry = await loadGeometry("slinger");
  giveJoints(geometry);
});

type Point = { x: number; y: number; z: number };

/** The bones of all points in some part of the model. */
function carriersOf(where: (point: Point) => boolean, least = 0.02): Set<number>[] {
  const at = geometry.getAttribute("position");
  return bonesOf(geometry, least).filter((_, i) =>
    where({ x: at.getX(i), y: at.getY(i), z: at.getZ(i) }),
  );
}

describe("the joints of the slinger", () => {
  test("carry every point of the surface completely", () => {
    const shares = geometry.getAttribute("boneShares");
    const used = new Set<number>();
    for (let i = 0; i < shares.count; i++) {
      const sum = [0, 1, 2, 3].reduce((total, k) => total + shares.getComponent(i, k), 0);
      expect(sum, `point ${i}`).toBeCloseTo(1, 5);
    }
    for (const bones of bonesOf(geometry, 0.4)) for (const bone of bones) used.add(bone);
    expect(used.size).toBe(BONES);
  });

  test("give each foot to its own leg", () => {
    LEG_BONES.forEach(({ end }, leg) => {
      const foot = carriersOf(({ x, y, z }) => y < 0.57 && Math.hypot(x - end.x, z - end.z) < 0.57);
      expect(foot.length).toBeGreaterThan(20);
      for (const bones of foot) expect([...bones]).toEqual([LEGS + 2 * leg + SPIKE]);
    });
  });

  test("leave the skull and the lance stiff", () => {
    const skull = carriersOf(({ y, z }) => y > 2.02 && z < 0.11 && z > -1.5 && y < 2.53);
    expect(skull.length).toBeGreaterThan(200);
    const its = skull.filter((bones) => !bones.has(LANCE));
    for (const bones of its) expect([...bones]).toEqual([BODY]);
    const lance = carriersOf(({ x, z }) => x < -0.92 && z < -1.5);
    expect(lance.length).toBeGreaterThan(20);
    for (const bones of lance) expect([...bones]).toEqual([LANCE]);
  });

  test("leave the prongs with the fork, and nothing between them and the lance", () => {
    const limbs = bonesOf(geometry, 0.01);
    const at = geometry.getAttribute("position");
    const faces = Array.from(geometry.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const corners = faces.slice(t, t + 3);
      const held = corners.filter((i) => limbs[i]?.has(LANCE));
      if (held.length === 0 || held.length === 3) continue;
      // Where it sits in the fork the surface may close, but nowhere along the lance.
      for (const i of held) {
        const far = Math.hypot(at.getX(i) - SEAT[0], at.getY(i) - SEAT[1], at.getZ(i) - SEAT[2]);
        expect(far, `triangle ${t / 3}`).toBeLessThan(0.29);
      }
    }
    const length = Math.hypot(...TIP.map((v, k) => v - (SEAT[k] ?? 0)));
    expect(length).toBeGreaterThan(2);
  });

  test("bend the tail from one piece to the next", () => {
    const tail = bonesOf(geometry, 0.02).filter((bones) =>
      [...bones].some((bone) => bone >= TAIL && bone < TAIL + TAIL_BONES),
    );
    expect(tail.length).toBeGreaterThan(300);
    for (const bones of tail) {
      const mine = [...bones].filter((bone) => bone !== BODY).sort((a, b) => a - b);
      expect((mine.at(-1) ?? 0) - (mine[0] ?? 0)).toBeLessThan(2);
      for (const bone of mine) expect(bone).toBeLessThan(LANCE);
    }
  });

  test("leave no surface between two legs", () => {
    const limbs = bonesOf(geometry, 0.3).map(
      (bones) => new Set([...bones].filter((b) => b >= LEGS).map((b) => (b - LEGS) >> 1)),
    );
    const faces = Array.from(geometry.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).flatMap((i) => [...(limbs[i] ?? [])]));
      expect(joined.size, `triangle ${t / 3}`).toBeLessThan(2);
    }
  });
});
