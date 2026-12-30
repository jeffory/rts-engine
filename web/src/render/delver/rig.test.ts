import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import {
  ARM_BONES,
  ARMS,
  BONES,
  CHEST,
  FOOT,
  giveJoints,
  HEAD,
  LEG_PARTS,
  LEGS,
  SHOVEL,
  SOLES,
  TAIL,
  TRUNK,
} from "./rig.ts";

let geometry: THREE.BufferGeometry;
beforeAll(async () => {
  geometry = await loadGeometry("delver");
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

describe("the joints of the delver", () => {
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
    SOLES.forEach(([x, bottom, z], leg) => {
      const foot = carriersOf((p) => p.y < bottom + 0.15 && Math.hypot(p.x - x, p.z - z) < 0.3);
      expect(foot.length, `leg ${leg}`).toBeGreaterThan(20);
      for (const bones of foot) expect([...bones]).toEqual([LEGS + LEG_PARTS * leg + FOOT]);
    });
  });

  test("leave both shovels and the hood stiff", () => {
    for (const side of [0, 1] as const) {
      const way = side === 0 ? -1 : 1;
      const shovel = carriersOf(({ x, y, z }) => x * way > 0 && y < 0.9 && z < -1.8);
      expect(shovel.length).toBeGreaterThan(150);
      for (const bones of shovel) expect([...bones]).toEqual([ARMS[side] + SHOVEL]);
    }
    const hood = carriersOf(({ y, z }) => y > 1.05 && z < -1.45);
    expect(hood.length).toBeGreaterThan(150);
    for (const bones of hood) expect([...bones]).toEqual([HEAD]);
  });

  test("bend the body from one part of it to the next", () => {
    const body = bonesOf(geometry, 0.02).filter((bones) =>
      [...bones].every((bone) => bone < ARMS[0]),
    );
    expect(body.length).toBeGreaterThan(1500);
    // They are numbered from the hood to the tail.
    for (const bones of body) {
      const mine = [...bones].sort((a, b) => a - b);
      expect((mine.at(-1) ?? 0) - (mine[0] ?? 0)).toBeLessThan(3);
    }
    expect([HEAD, CHEST, TRUNK, TAIL]).toEqual(
      [HEAD, CHEST, TRUNK, TAIL].toSorted((a, b) => a - b),
    );
  });

  test("leave no surface between two limbs", () => {
    const limbs = bonesOf(geometry, 0.3).map(
      (bones) =>
        new Set(
          [...bones]
            .filter((bone) => bone >= ARMS[0])
            .map((bone) =>
              bone >= LEGS ? 10 + Math.floor((bone - LEGS) / LEG_PARTS) : bone < ARMS[1] ? 0 : 1,
            ),
        ),
    );
    const faces = Array.from(geometry.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).flatMap((i) => [...(limbs[i] ?? [])]));
      expect(joined.size, `triangle ${t / 3}`).toBeLessThan(2);
    }
  });

  test("have arms that are equally long", () => {
    const [left, right] = ARM_BONES;
    expect(left.lengths).toEqual(right.lengths);
    expect(left.lengths[0] + left.lengths[1]).toBeGreaterThan(0.9);
  });
});
