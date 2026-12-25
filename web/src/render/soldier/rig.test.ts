import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import { giveJoints, LEFT_LEG, RIGHT_LEG, WEAPON } from "./rig.ts";
import { MODELS } from "./testing.ts";

describe.each(MODELS)("the joints of the %s", (model) => {
  test("carry every point of the surface completely", async () => {
    const geometry = await loadGeometry(model);
    giveJoints(model, geometry);
    const shares = geometry.getAttribute("boneShares");
    for (let i = 0; i < shares.count; i++) {
      const sum = [0, 1, 2, 3].reduce((total, k) => total + shares.getComponent(i, k), 0);
      expect(sum, `point ${i}`).toBeCloseTo(1, 5);
    }
  });

  test("put the hips over the origin", async () => {
    const geometry = await loadGeometry(model);
    const { middle, left, right } = giveJoints(model, geometry);
    expect([middle[0], middle[2]]).toEqual([0, 0]);
    expect(left.hip[0]).toBeLessThan(-0.1);
    expect(right.hip[0]).toBeGreaterThan(0.1);
  });

  test("give each foot to its own leg", async () => {
    const geometry = await loadGeometry(model);
    const { left, right } = giveJoints(model, geometry);
    const at = geometry.getAttribute("position");
    const bones = bonesOf(geometry, 0.5);
    for (const [leg, bone] of [
      [left, LEFT_LEG],
      [right, RIGHT_LEG],
    ] as const) {
      const near = bones.filter((_, i) => {
        const off = Math.hypot(at.getX(i) - leg.ankle[0], at.getZ(i) - leg.ankle[2]);
        return at.getY(i) < 0.12 && off < 0.14;
      });
      expect(near.length).toBeGreaterThan(3);
      for (const carriers of near) expect([...carriers]).toEqual([bone + 2]);
    }
  });

  test("leave no surface between the legs, or a leg and the weapon", async () => {
    const geometry = await loadGeometry(model);
    const before = geometry.getIndex()?.count ?? 0;
    giveJoints(model, geometry);
    const limbs = bonesOf(geometry, 0.75).map(([bone = 0]) =>
      bone === WEAPON
        ? "arms"
        : bone >= RIGHT_LEG
          ? "right"
          : bone >= LEFT_LEG
            ? "left"
            : undefined,
    );
    const faces = Array.from(geometry.getIndex()?.array ?? []);
    for (let t = 0; t < faces.length; t += 3) {
      const joined = new Set(faces.slice(t, t + 3).map((i) => limbs[i]));
      joined.delete(undefined);
      expect(joined.size, `triangle ${t / 3}`).toBeLessThan(2);
    }
    // Only a few had to go.
    expect(faces.length).toBeGreaterThan(before * 0.97);
  });
});

test("the muzzle is at the front end of the weapon", async () => {
  for (const model of ["rifleman", "gunner"]) {
    const geometry = await loadGeometry(model);
    const { muzzle } = giveJoints(model, geometry);
    const at = geometry.getAttribute("position");
    const front = Math.min(...Array.from({ length: at.count }, (_, i) => at.getZ(i)));
    expect(muzzle?.[2]).toBeCloseTo(front, 1);
  }
  // Nobody shoots with a shovel.
  expect(giveJoints("engineer", await loadGeometry("engineer")).muzzle).toBeUndefined();
});

test("the open hands of the rifleman close around a handle", async () => {
  const open = await loadGeometry("rifleman");
  const closed = open.clone();
  giveJoints("rifleman", closed);
  const reach = (geometry: THREE.BufferGeometry) => {
    const at = geometry.getAttribute("position");
    return Math.max(...Array.from({ length: at.count }, (_, i) => Math.abs(at.getX(i))));
  };
  expect(reach(closed)).toBeLessThan(reach(open) - 0.03);
});

test("a model that nobody measured is refused", () => {
  expect(() => giveJoints("horse", new THREE.BufferGeometry())).toThrow("horse");
});
