import type * as THREE from "three";
import { beforeAll, describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import { ARMS, BONES, FOOT, giveJoints, HAMMER, HAMMERS, HOMES, HOOD, LEGS } from "./rig.ts";

let geometry: THREE.BufferGeometry;
beforeAll(async () => {
  geometry = await loadGeometry("breaker");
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

describe("the joints of the breaker", () => {
  test("carry every point of the surface completely", () => {
    const shares = geometry.getAttribute("boneShares");
    const used = new Set<number>();
    for (let i = 0; i < shares.count; i++) {
      const sum = [0, 1, 2, 3].reduce((total, k) => total + shares.getComponent(i, k), 0);
      expect(sum, `point ${i}`).toBeCloseTo(1, 5);
    }
    for (const bones of bonesOf(geometry, 0.5)) for (const bone of bones) used.add(bone);
    expect(used.size).toBe(BONES);
  });

  test("leave the hammers stiff, and the hood", () => {
    ARMS.forEach((arm, side) => {
      const mine = ({ x }: Point) => (side === 1 ? x > 1.2 : x < -1.2);
      const hammer = carriersOf((p) => mine(p) && p.y < 1.2);
      expect(hammer.length).toBeGreaterThan(150);
      for (const bones of hammer) expect([...bones]).toEqual([arm + HAMMER]);
    });
    const hood = carriersOf(({ y }) => y > 2.85);
    expect(hood.length).toBeGreaterThan(150);
    for (const bones of hood) expect([...bones]).toEqual([HOOD]);
  });

  test("give each foot to its own leg, below where that belongs", () => {
    HOMES.forEach(({ right, ahead }, leg) => {
      const near = ({ x, y, z }: Point) => y < 0.1 && Math.hypot(x - right, z + ahead) < 0.3;
      const foot = carriersOf(near);
      expect(foot.length).toBeGreaterThan(5);
      for (const bones of foot) expect([...bones]).toEqual([LEGS + 3 * leg + FOOT]);
    });
    const feet = carriersOf(({ x, y }) => y < 0.1 && Math.abs(x) < 1);
    const each = HOMES.map((_, leg) => LEGS + 3 * leg + FOOT);
    for (const bones of feet) for (const bone of bones) expect(each).toContain(bone);
  });

  test("have the hammers where the model has them", () => {
    const at = geometry.getAttribute("position");
    HAMMERS.forEach(({ right, ahead }, side) => {
      const points = Array.from({ length: at.count }, (_, i) => i).filter(
        (i) => at.getY(i) < 0.8 && (side === 1 ? at.getX(i) > 1.2 : at.getX(i) < -1.2),
      );
      const middle = (of: (i: number) => number) =>
        (Math.min(...points.map(of)) + Math.max(...points.map(of))) / 2;
      expect(middle((i) => at.getX(i))).toBeCloseTo(right, 1);
      expect(-middle((i) => at.getZ(i))).toBeCloseTo(ahead, 1);
    });
  });

  test("leave no surface between two limbs", () => {
    const firsts = [...ARMS, ...HOMES.map((_, leg) => LEGS + 3 * leg)];
    const limbs = bonesOf(geometry, 0.3).map(
      (bones) =>
        new Set(
          [...bones]
            .filter((bone) => bone > HOOD)
            .map((bone) => firsts.filter((first) => first <= bone).at(-1)),
        ),
    );
    const faces = Array.from(geometry.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).flatMap((i) => [...(limbs[i] ?? [])]));
      expect(joined.size, `triangle ${t / 3}`).toBeLessThan(2);
    }
  });
});
