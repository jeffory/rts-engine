import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { bonesOf, loadGeometry } from "../testing.ts";
import {
  BARRELS,
  giveJoints,
  LEFT_ARM,
  LEFT_LEG,
  RIGHT_ARM,
  RIGHT_LEG,
  TOOL,
  TORSO,
  WEAPON,
} from "./rig.ts";
import { MODELS } from "./testing.ts";

/** Its gun has more moving parts. */
/** Those without anything that turns on it. */
const PLAIN = MODELS.filter((model) => model !== "minigunner" && model !== "driller");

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
    const { middle, leftLeg, rightLeg } = giveJoints(model, geometry);
    expect([middle[0], middle[2]]).toEqual([0, 0]);
    expect(leftLeg.hip[0]).toBeLessThan(-0.1);
    expect(rightLeg.hip[0]).toBeGreaterThan(0.1);
  });

  test("give each foot to its own leg", async () => {
    const geometry = await loadGeometry(model);
    const { leftLeg, rightLeg } = giveJoints(model, geometry);
    const at = geometry.getAttribute("position");
    const bones = bonesOf(geometry, 0.5);
    for (const [leg, bone] of [
      [leftLeg, LEFT_LEG],
      [rightLeg, RIGHT_LEG],
    ] as const) {
      const near = bones.filter((_, i) => {
        const off = Math.hypot(at.getX(i) - leg.ankle[0], at.getZ(i) - leg.ankle[2]);
        return at.getY(i) < 0.12 && off < 0.14;
      });
      expect(near.length).toBeGreaterThan(3);
      for (const carriers of near) expect([...carriers]).toEqual([bone + 2]);
    }
  });

  test("leave no surface between the legs", async () => {
    const geometry = await loadGeometry(model);
    const before = geometry.getIndex()?.count ?? 0;
    giveJoints(model, geometry);
    const limbs = bonesOf(geometry, 0.75).map(([bone = 0]) =>
      bone < LEFT_LEG || bone >= LEFT_ARM ? undefined : bone >= RIGHT_LEG ? "right" : "left",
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

  test("give the hands to nothing but the hands, also once they are closed", async () => {
    const geometry = await loadGeometry(model);
    const spread = geometry.clone().getAttribute("position");
    const { leftArm, rightArm } = giveJoints(model, geometry);
    const bones = bonesOf(geometry, 0.01);
    for (const [arm, bone, side] of [
      [leftArm, LEFT_ARM, -1],
      [rightArm, RIGHT_ARM, 1],
    ] as const) {
      const beyond = Math.abs(arm.wrist[0]) + 0.04;
      const hand = bones.filter((_, i) => spread.getX(i) * side > beyond && spread.getZ(i) > -0.9);
      expect(hand.length).toBeGreaterThan(20);
      for (const carriers of hand) expect([...carriers]).toEqual([bone + 2]);
    }
  });
});

describe.each(PLAIN)("the joints of the %s", (model) => {
  test("keep what is carried in one piece", async () => {
    const geometry = await loadGeometry(model);
    const at = geometry.clone().getAttribute("position");
    const { tool, bipod } = giveJoints(model, geometry);
    const carriers = bonesOf(geometry, 0.01);
    const of = (from: number, to: number) =>
      new Set(
        carriers.flatMap((bones, i) => (at.getZ(i) > from && at.getZ(i) < to ? [...bones] : [])),
      );
    // Except for the legs of a gun, which fold.
    const legs = [...of(-1.86, -1.8)].filter((bone) => bone !== WEAPON);
    expect(legs).toEqual(bipod ? [TOOL] : []);
    expect([...new Set([...of(-2.4, -1.86), ...of(-1.8, -0.9)])]).toEqual([WEAPON]);
    expect([...of(-9, -2.48)]).toEqual(tool ? [TOOL] : []);
  });
});

test("the drill turns, and what it is in does not", async () => {
  const geometry = await loadGeometry("driller");
  const at = geometry.clone().getAttribute("position");
  giveJoints("driller", geometry);
  const carriers = bonesOf(geometry, 0.01);
  const of = (from: number, to: number) =>
    new Set(
      carriers.flatMap((bones, i) => (at.getZ(i) > from && at.getZ(i) < to ? [...bones] : [])),
    );
  expect([...of(-9, -2)]).toEqual([BARRELS]);
  expect([...of(-1.94, -0.9)]).toEqual([WEAPON]);
});

test("the crane of the rigger goes along with the chest", async () => {
  const geometry = await loadGeometry("rigger");
  const at = geometry.clone().getAttribute("position");
  giveJoints("rigger", geometry);
  const crane = bonesOf(geometry, 0.01).filter((_, i) => at.getY(i) > 2.15);
  expect(crane.length).toBeGreaterThan(30);
  for (const carriers of crane) expect([...carriers]).toEqual([TORSO]);
});

test("the muzzle is at the front end of the weapon", async () => {
  for (const model of MODELS) {
    const geometry = await loadGeometry(model);
    const { muzzle } = giveJoints(model, geometry);
    const at = geometry.getAttribute("position");
    const fronts = bonesOf(geometry, 0.5).map(([bone], i) =>
      bone === WEAPON || bone === BARRELS ? at.getZ(i) : 0,
    );
    // The rocket in the launcher sticks out of it.
    const out = model === "launcher" ? 0.35 : 0;
    expect(Math.abs(muzzle[2] - out - Math.min(...fronts)), model).toBeLessThan(0.08);
  }
});

test("a minigun has barrels that turn, legs that fold, and nothing else that moves", async () => {
  const geometry = await loadGeometry("minigunner");
  const { barrels, bipod } = giveJoints("minigunner", geometry);
  if (!barrels || !bipod) throw new Error("something is missing");
  const at = geometry.getAttribute("position");
  const carriers = bonesOf(geometry, 0.01);
  const boxOf = (bone: number) => {
    const box = new THREE.Box3();
    carriers.forEach((bones, i) => {
      if (at.getZ(i) > -0.9 || !bones.has(bone)) return;
      expect([...bones]).toEqual([bone]);
      box.expandByPoint(new THREE.Vector3().fromBufferAttribute(at, i));
    });
    return box;
  };
  const [turning, legs, gun] = [BARRELS, TOOL, WEAPON].map(boxOf);
  if (!turning || !legs || !gun) throw new Error("something is missing");
  // A thick bundle around the point about which it turns.
  const [middle, size] = [turning.getCenter(new THREE.Vector3()), new THREE.Vector3()];
  expect(middle.x).toBeCloseTo(barrels[0], 1);
  expect(middle.y).toBeCloseTo(barrels[1], 1);
  expect(turning.getSize(size).x).toBeGreaterThan(0.22);
  expect(size.z).toBeGreaterThan(0.5);
  expect(legs.min.y).toBeCloseTo(bipod.feet[1], 2);
  expect(legs.max.y).toBeCloseTo(bipod.hinge[1], 1);
  // The box, the stock and the chute, behind the barrels.
  expect(gun.min.z).toBeGreaterThan(turning.min.z + 0.4);
  expect(gun.getSize(size).z).toBeGreaterThan(0.9);
});

test("planks and shells go along with the chest, and not with the head", async () => {
  for (const model of ["engineer", "mortar"]) {
    const geometry = await loadGeometry(model);
    giveJoints(model, geometry);
    const at = geometry.getAttribute("position");
    // As high as the head, but well behind it.
    const behind = bonesOf(geometry, 0.01).filter((_, i) => at.getY(i) > 1.8 && at.getZ(i) > 0.3);
    expect(behind.length, model).toBeGreaterThan(8);
    for (const carriers of behind) expect([...carriers]).toEqual([TORSO]);
  }
});

test("the boxes of a frame go along with the chest, and struts lead from them to the arms", async () => {
  const geometry = await loadGeometry("hand");
  const at = geometry.clone().getAttribute("position");
  giveJoints("hand", geometry);
  const bones = bonesOf(geometry, 0.01);
  const over = (from: number, to: number, above: number) =>
    bones.filter((_, i) => {
      const out = Math.abs(at.getX(i));
      return at.getZ(i) > -0.9 && out > from && out < to && at.getY(i) > above;
    });
  const boxes = over(0.18, 0.45, 1.84);
  expect(boxes.length).toBeGreaterThan(30);
  for (const carriers of boxes) expect([...carriers]).toEqual([TORSO]);
  // With points at their ends only, they stay straight.
  const faces = Array.from(geometry.getIndex()?.array ?? []);
  for (const arm of [LEFT_ARM, RIGHT_ARM]) {
    const struts = Array.from({ length: faces.length / 3 }, (_, t) => {
      const corners = faces.slice(t * 3, t * 3 + 3).map((i) => [...(bones[i] ?? [])].join());
      return corners.includes(`${TORSO}`) && corners.includes(`${arm}`) ? 1 : 0;
    });
    expect(struts.reduce<number>((sum, n) => sum + n, 0)).toBeGreaterThan(7);
  }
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
