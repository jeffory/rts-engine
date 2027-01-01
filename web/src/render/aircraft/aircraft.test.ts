import * as THREE from "three";
import { expect, test } from "vitest";
import { SOARS_M } from "../aloft.ts";
import type { Situation, Struck } from "../figures.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { bent, carry, loadShapes, stretched } from "../testing.ts";
import { joined } from "../vehicle/machines.ts";
import { Aircraft, bend, type Flies, type Pose, STILL_AFTER } from "./aircraft.ts";
import { boneNamed, bonesIn, FLIERS, type Flier, giveWings } from "./rig.ts";

const STEP = 1 / 60;
const HOW: Flies = { leans: { speed: 0.03, change: 0.03, most: 0.4 }, sways: 0.2 };
const STRUCK = {} as Struck;

/** Above level ground at the height of its own. */
const calm = (ground = 0) => ({ heading: 0, ground: () => ground }) as unknown as Situation;

function pass(craft: Aircraft, seconds: number, moved = 0): void {
  for (let t = 0; t < seconds; t += STEP) craft.advance(moved * STEP, calm(), STEP);
}

test("it stays up and never stands quite still", () => {
  const craft = new Aircraft(0, HOW);
  const seen: number[] = [];
  for (let i = 0; i < 20; i++) {
    pass(craft, 0.3);
    seen.push(craft.pose().up);
  }
  expect(Math.max(...seen) - Math.min(...seen)).toBeGreaterThan(0.1);
  for (const up of seen) expect(Math.abs(up - SOARS_M)).toBeLessThan(0.5);
  expect(craft.doing).toBe("hover");
  pass(craft, 1, 8);
  expect(craft.doing).toBe("fly");
  expect(craft.pose().pitch).toBeGreaterThan(0.1);
});

test("neighbours are not equally high", () => {
  const heights = [0, 1, 2, 3, 4].map((id) => new Aircraft(id, { ...HOW, sways: 0 }).flies);
  expect(new Set(heights).size).toBe(5);
});

test("only those who strike by hand come down for it, and go up again", () => {
  const [diver, shooter] = [new Aircraft(0, { ...HOW, dives: true }), new Aircraft(0, HOW)];
  for (const craft of [diver, shooter]) {
    craft.fire(0, STRUCK);
    pass(craft, 1);
  }
  expect(diver.pose().up).toBeLessThan(2);
  expect(diver.doing).toBe("dive");
  expect(shooter.pose().up).toBeGreaterThan(SOARS_M - 1);
  pass(diver, 5);
  expect(diver.pose().up).toBeGreaterThan(SOARS_M - 1);
});

test("one that was hit falls to the ground, faster and faster, and stays there", () => {
  for (const ground of [0, -3, 2]) {
    const craft = new Aircraft(1, HOW);
    pass(craft, 1);
    const from = craft.pose().up;
    const fallen = craft.die(calm(ground));
    const lands = craft.crash?.after ?? 0;
    expect(lands).toBeGreaterThan(1);
    expect(lands).toBeLessThan(STILL_AFTER);
    expect(fallen(0).up).toBeCloseTo(from);
    const [first, last] = [from - fallen(lands / 2).up, fallen(lands / 2).up - ground];
    expect(last).toBeGreaterThan(first * 2);
    expect(fallen(lands).up).toBeCloseTo(ground);
    expect(fallen(lands + 5)).toEqual(fallen(lands));
  }
});

test("engines point up to hover and ahead to fly, and rotors stop on the ground", () => {
  const craft = new Aircraft(0, HOW);
  pass(craft, 2);
  const hovers = craft.pose();
  expect(hovers.tilt).toBeGreaterThan(0.4);
  pass(craft, 4, 8);
  expect(craft.pose().tilt).toBeLessThan(0.05);
  expect(craft.pose().turned - hovers.turned).toBeGreaterThan(40);
  const fallen = craft.die(calm());
  const lands = craft.crash?.after ?? 0;
  const turned = (age: number) => fallen(age).turned;
  expect(turned(0)).toBeCloseTo(craft.pose().turned);
  expect(turned(0.2) - turned(0)).toBeGreaterThan(turned(lands) - turned(lands - 0.2));
});

test("wings beat and glide, are held up in a dive, and hang down on the ground", () => {
  const craft = new Aircraft(0, { ...HOW, dives: true });
  const arms: number[] = [];
  for (let i = 0; i < 200; i++) {
    pass(craft, 0.05);
    arms.push(craft.pose().arm);
  }
  expect(Math.max(...arms)).toBeGreaterThan(0.4);
  expect(Math.min(...arms)).toBeLessThan(-0.4);
  craft.fire(0, STRUCK);
  pass(craft, 1);
  expect(craft.pose().arm).toBeGreaterThan(0.6);
  const fallen = craft.die(calm());
  expect(fallen(9).arm).toBeLessThan(0);
});

test("what it fires from takes turns", () => {
  const craft = new Aircraft(0, HOW);
  const used = [0, 1].map(() => {
    craft.fire(0);
    return craft.barrel;
  });
  expect(used).toEqual([0, 1]);
});

const LEVEL: Pose = {
  ...{ up: 0, pitch: 0, roll: 0, spin: 0 },
  ...{ tilt: 0, turned: 0, arm: 0, hand: 0 },
};
const of = (model: string): Flier => FLIERS[model] as Flier;
const bonesFor = (flier: Flier, pose: Partial<Pose>) => {
  const bones = new Float32Array(bonesIn(flier) * NUMBERS_PER_BONE);
  bend(bones, 0, { ...LEVEL, ...pose }, { middle: 1, flier });
  return bones;
};
const boxOf = (shape: THREE.BufferGeometry | undefined) =>
  new THREE.Box3().setFromBufferAttribute(shape?.getAttribute("position") as THREE.BufferAttribute);

test.each(Object.keys(FLIERS))(
  "the %s stands on the ground and has few triangles",
  async (model) => {
    const shapes = [...(await loadShapes(model)).values()];
    const whole = shapes.reduce((box, shape) => box.union(boxOf(shape)), new THREE.Box3());
    expect(whole.min.y).toBeCloseTo(0, 1);
    const triangles = shapes.reduce((sum, shape) => sum + (shape.getIndex()?.count ?? 0) / 3, 0);
    expect(triangles).toBeLessThan(model === "flock" ? 1100 : 4000);
    for (const muzzle of of(model).muzzles) {
      expect(whole.expandByScalar(0.1).containsPoint(new THREE.Vector3(...muzzle))).toBe(true);
    }
  },
);

test("the rotors of the lifter turn about their middles, above everything else", async () => {
  const shapes = await loadShapes("lifter");
  const hull = boxOf(shapes.get("body"));
  of("lifter").rotors?.forEach((middle, i) => {
    const rotor = boxOf(shapes.get(`rotor ${i}`));
    const { x, z } = rotor.getCenter(new THREE.Vector3());
    expect(Math.hypot(x - middle[0], z - middle[2])).toBeLessThan(0.03);
    expect(rotor.max.y).toBeGreaterThan(hull.max.y - 0.2);
    const bones = bonesFor(of("lifter"), { turned: 1 });
    expect(carry(bones, 1 + i, middle).map((v) => Math.round(v * 100) / 100)).toEqual(
      middle.map((v) => Math.round(v * 100) / 100),
    );
  });
});

test("the engines of the gunship stay beside its wings when they point up", async () => {
  const shapes = await loadShapes("gunship");
  const flier = of("gunship");
  for (const i of [0, 1]) {
    const pod = shapes.get(`pod ${i}`) as THREE.BufferGeometry;
    const geometry = joined(boneNamed, new Map([[`pod ${i}`, pod]]));
    const up = bent(geometry, bonesFor(flier, { tilt: 0.6 }));
    // Nothing of them comes nearer to the middle, and their front ends go up.
    expect(Math.min(...up.map(({ x }) => Math.abs(x)))).toBeGreaterThan(1.6);
    const front = up.reduce((a, b) => (b.z < a.z ? b : a));
    expect(front.y).toBeGreaterThan(1.9);
  }
});

test("the wings of the flock bend without tearing, and nothing else moves with them", async () => {
  const shape = (await loadShapes("flock")).get("body") as THREE.BufferGeometry;
  giveWings(shape);
  const flier = of("flock");
  const at = shape.getAttribute("position") as THREE.BufferAttribute;
  const flat = Array.from({ length: at.count }, (_, i) =>
    new THREE.Vector3().fromBufferAttribute(at, i),
  );
  for (const pose of [
    { arm: 0.5, hand: 0.4 },
    { arm: -0.5, hand: -0.4 },
  ]) {
    const bones = bonesFor(flier, pose);
    const moved = bent(shape, bones);
    const tips = flat.flatMap(({ x }, i) => (Math.abs(x) > 1.1 ? [i] : []));
    for (const i of tips) {
      const rose = (moved[i]?.y ?? 0) - (flat[i]?.y ?? 0);
      expect(Math.sign(rose)).toBe(Math.sign(pose.arm));
      expect(Math.abs(rose)).toBeGreaterThan(0.4);
    }
    // Its skull is ahead of the wings, and its feet are below them.
    flat.forEach((point, i) => {
      if (Math.abs(point.x) > 0.17 || (point.z > -0.15 && point.y > 0.4)) return;
      expect(point.distanceTo(moved[i] as unknown as THREE.Vector3)).toBeLessThan(0.02);
    });
    expect(stretched(shape, bones)).toBeLessThan(0.12);
  }
});
