import { describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import { ARM, BODY, FRONT, giveJoints, HIND, HOOD, RIG } from "./rig.ts";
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
      ...RIG.hind.map((limb, side) => [limb, (HIND[side] ?? 0) + 2] as const),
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

  test("leave the dark inside of the hood to the body, though the blades pass close by", async () => {
    const geometry = await loadGeometry("creature");
    giveJoints(geometry);
    const at = geometry.getAttribute("position");
    const inside = bonesOf(geometry, 0.1).filter(
      (_, i) => Math.abs(at.getX(i)) < 0.2 && at.getY(i) > 1.2 && at.getZ(i) < -0.2,
    );
    expect(inside.length).toBeGreaterThan(20);
    for (const carriers of inside) {
      for (const bone of carriers) expect([BODY, HOOD]).toContain(bone);
    }
  });

  test("leave no surface between two limbs", async () => {
    const geometry = await loadGeometry("creature");
    giveJoints(geometry);
    const limbs = bonesOf(geometry, 0.3).map(
      (carriers) =>
        new Set(
          [...carriers]
            .filter((bone) => partOf(bone) !== "body")
            .map((bone) => [...ARM, ...FRONT, ...HIND].filter((first) => first <= bone).at(-1)),
        ),
    );
    const faces = Array.from(geometry.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).flatMap((i) => [...(limbs[i] ?? [])]));
      expect(joined.size, `triangle ${t / 3}`).toBeLessThan(2);
    }
  });
});
