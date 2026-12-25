import { describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import { ARM, CHEST, FRONT, giveJoints, HEAD, HIND, RIG } from "./rig.ts";
import { partOf } from "./testing.ts";

describe("the joints of the creature", () => {
  test("carry every point of the surface completely", async () => {
    const geometry = await loadGeometry("creature");
    giveJoints(geometry);
    const shares = geometry.getAttribute("boneShares");
    for (let i = 0; i < shares.count; i++) {
      const sum = [0, 1, 2, 3].reduce((total, k) => total + shares.getComponent(i, k), 0);
      expect(sum, `point ${i}`).toBeCloseTo(1, 5);
    }
  });

  test("give each foot and each blade to its own limb", async () => {
    const geometry = await loadGeometry("creature");
    giveJoints(geometry);
    const at = geometry.getAttribute("position");
    const bones = bonesOf(geometry, 0.5);
    const ends = [
      ...RIG.front.map((limb, side) => [limb, (FRONT[side] ?? 0) + 2] as const),
      ...RIG.hind.map((limb, side) => [limb, (HIND[side] ?? 0) + 3] as const),
      ...RIG.arms.map((limb, side) => [limb, (ARM[side] ?? 0) + 2] as const),
    ];
    expect(ends.length).toBe(6);
    for (const [limb, bone] of ends) {
      const end = limb.joints.at(-1);
      const near = bones.filter((_, i) => {
        const off = Math.hypot(at.getX(i) - (end?.x ?? 9), at.getZ(i) - (end?.z ?? 9));
        return at.getY(i) < 0.1 && off < 0.2;
      });
      expect(near.length).toBeGreaterThan(1);
      for (const carriers of near) expect([...carriers]).toEqual([bone]);
    }
  });

  test("leave the jaw to the head, though the blades pass close by", async () => {
    const geometry = await loadGeometry("creature");
    giveJoints(geometry);
    const at = geometry.getAttribute("position");
    const jaw = bonesOf(geometry, 0.1).filter(
      (_, i) => Math.abs(at.getX(i)) < 0.16 && at.getY(i) > 0.5 && at.getZ(i) < -1.1,
    );
    expect(jaw.length).toBeGreaterThan(20);
    for (const carriers of jaw) {
      for (const bone of carriers) expect([CHEST, HEAD]).toContain(bone);
    }
  });

  test("leave no surface between limbs where they part", async () => {
    const geometry = await loadGeometry("creature");
    const before = geometry.getIndex()?.count ?? 0;
    giveJoints(geometry);
    const at = geometry.getAttribute("position");
    const limbs = bonesOf(geometry, 0.75).map(([bone = 0]) => {
      if (partOf(bone) === "body") return undefined;
      return [...FRONT, ...HIND, ...ARM].filter((first) => first <= bone).at(-1);
    });
    const faces = Array.from(geometry.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const corners = faces.slice(t, t + 3);
      if (corners.every((i) => at.getY(i) > 0.68)) continue;
      const joined = new Set(corners.map((i) => limbs[i]));
      joined.delete(undefined);
      expect(joined.size, `triangle ${t / 3}`).toBeLessThan(2);
    }
    // Only a few had to go.
    expect(faces.length).toBeGreaterThan(before * 0.99);
  });
});
