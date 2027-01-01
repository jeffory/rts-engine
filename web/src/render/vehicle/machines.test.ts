import * as THREE from "three";
import { expect, test } from "vitest";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { bent, carry, loadShapes } from "../testing.ts";
import { joined, MACHINES } from "./machines.ts";
import {
  ARM,
  boneNamed,
  bonesIn,
  DRUM,
  GUN,
  HULL,
  linkOf,
  type Rig,
  TURRET,
  WHEELS,
} from "./rig.ts";
import { bend, type Pose } from "./vehicle.ts";

const PARKED: Pose = { turret: 0, recoil: 0, rolled: 0, curve: 0, swung: 0, up: 1 };
/** Length and width of the hull in `data/units.json`, in metres. */
const HULLS = { roadheader: [6.4, 3.2], hauler: [6.5, 2.9], charge_thrower: [3, 2.2] } as const;
/** Of these it is the length and width of the wreck, and the model only comes close to it. */
const WRECKS = {
  flak_car: [4.5, 2.8],
  rod_gun: [5.2, 2.6],
  scrap_thrower: [5.2, 2.6],
  excavator: [11, 5.6],
} as const;
const names = Object.keys(HULLS) as (keyof typeof HULLS)[];
const others = Object.keys(WRECKS) as (keyof typeof WRECKS)[];
const all = [...names, ...others];

const boxOf = (shape: THREE.BufferGeometry | undefined) => {
  if (!shape) throw new Error("no such part");
  return new THREE.Box3().setFromBufferAttribute(
    shape.getAttribute("position") as THREE.BufferAttribute,
  );
};
const middleOf = (box: THREE.Box3) => box.getCenter(new THREE.Vector3());

test("each mesh of a machine moves with the bone it is named after", () => {
  const dot = (x: number) => {
    const shape = new THREE.BufferGeometry();
    shape.setAttribute("position", new THREE.BufferAttribute(new Float32Array([x, 0, 0]), 3));
    return shape.setIndex([0, 0, 0]);
  };
  const parts = ["hull", "turret", "gun", "arm", "drum", "wheel 0", "wheel 3"];
  const rig = MACHINES.hauler;
  const all = joined(
    (name) => boneNamed(rig, name),
    new Map(parts.map((name, i) => [name, dot(i)])),
  );
  const bones = all.getAttribute("boneIds");
  const of = (point: number) => [all.getAttribute("position").getX(point), bones.getX(point)];
  expect(parts.map((_, i) => of(i))).toEqual(
    [HULL, TURRET, GUN, ARM, DRUM, WHEELS, WHEELS + 3].map((bone, i) => [i, bone]),
  );
  expect(() => joined((name) => boneNamed(rig, name), new Map([["hul", dot(0)]]))).toThrow("hul");
});

test.each(names)("the %s has the size of its hull, and few triangles", async (name) => {
  const shapes = await loadShapes(name);
  const hull = boxOf(shapes.get("hull"));
  // Without what stands out at the sides, such as legs.
  const size = hull.getSize(new THREE.Vector3());
  const [long, wide] = HULLS[name];
  expect(Math.abs(size.z - long)).toBeLessThan(0.3);
  expect(Math.abs(size.x - wide)).toBeLessThan(0.3);
  expect(Math.abs(middleOf(hull).z)).toBeLessThan(0.2);
  const lowest = [...shapes.values()].map((shape) => boxOf(shape).min.y);
  expect(Math.min(...lowest)).toBeCloseTo(0, 1);
  const triangles = [...shapes.values()].map((shape) => (shape.getIndex()?.count ?? 0) / 3);
  expect(triangles.reduce((a, b) => a + b)).toBeLessThan(5000);
});

test.each(others)("the %s is about as large as its wreck, and has few triangles", async (name) => {
  const shapes = await loadShapes(name);
  const whole = new THREE.Box3();
  for (const [part, shape] of shapes) {
    if (part !== "gun" && part !== "drum") whole.union(boxOf(shape));
  }
  const size = whole.getSize(new THREE.Vector3());
  const [long, wide] = WRECKS[name];
  expect(Math.abs(size.z / long - 1)).toBeLessThan(0.12);
  expect(Math.abs(size.x / wide - 1)).toBeLessThan(0.2);
  expect(whole.min.y).toBeCloseTo(0, 1);
  const triangles = [...shapes.values()].map((shape) => (shape.getIndex()?.count ?? 0) / 3);
  expect(triangles.reduce((a, b) => a + b)).toBeLessThan(name === "excavator" ? 7500 : 5000);
});

test.each(others)("the barrels of the %s end at their muzzles", async (name) => {
  const shapes = await loadShapes(name);
  const { muzzle, muzzles = [muzzle], along, mount }: Rig = MACHINES[name];
  const at = shapes.get("gun")?.getAttribute("position") as THREE.BufferAttribute;
  const way = new THREE.Vector3(...(along ?? mount?.along ?? [0, 0, -1]));
  expect(way.length()).toBeCloseTo(1, 2);
  expect(muzzles[0]).toEqual(muzzle);
  for (const mouth of muzzles) {
    const middle = new THREE.Vector3(...mouth);
    const around = Array.from({ length: at.count }, (_, i) =>
      new THREE.Vector3().fromBufferAttribute(at, i).sub(middle),
    ).filter((point) => point.length() < 0.3);
    // Nothing is further out, and the rim goes all the way round it.
    expect(Math.max(...around.map((point) => point.dot(way)))).toBeLessThan(0.12);
    const rim = around.filter((point) => Math.abs(point.dot(way)) < 0.12);
    const middleOfRim = new THREE.Box3().setFromPoints(rim).getCenter(new THREE.Vector3());
    expect(middleOfRim.length()).toBeLessThan(0.1);
  }
});

test.each(all)("the joints of the %s are where its parts are", async (name) => {
  const shapes = await loadShapes(name);
  const { ring, muzzle, wheels, arm, mount, along }: Rig = MACHINES[name];
  const gun = boxOf(shapes.get("gun"));
  expect(
    gun
      .clone()
      .expandByScalar(0.05)
      .containsPoint(new THREE.Vector3(...muzzle)),
  ).toBe(true);
  // Half of the rim of a barrel that points up is further ahead than its middle.
  expect(muzzle[2] - gun.min.z).toBeLessThan(mount || along ? 0.2 : 0.1);
  if (!mount) {
    const turret = boxOf(shapes.get("turret") ?? shapes.get("gun")).expandByScalar(0.1);
    expect(turret.containsPoint(new THREE.Vector3(...ring))).toBe(true);
  }
  if (arm) {
    expect(
      middleOf(boxOf(shapes.get("drum"))).distanceTo(new THREE.Vector3(...arm.drum)),
    ).toBeLessThan(0.08);
  }
  wheels.forEach(({ middle, radius }, i) => {
    const wheel = boxOf(shapes.get(`wheel ${i}`));
    expect(middleOf(wheel).distanceTo(new THREE.Vector3(...middle))).toBeLessThan(0.06);
    expect(wheel.max.y - wheel.min.y).toBeCloseTo(2 * radius, 1);
  });
});

test.each(["roadheader", "hauler"] as const)(
  "the gun of the %s swings round without going through its hull",
  async (name) => {
    const shapes = await loadShapes(name);
    const rig = MACHINES[name];
    const geometry = joined((name) => boneNamed(rig, name), shapes);
    const hull = shapes.get("hull")?.getAttribute("position") as THREE.BufferAttribute;
    for (let turn = 0; turn < 12; turn++) {
      const bones = new Float32Array(bonesIn(rig) * NUMBERS_PER_BONE);
      bend(bones, 0, rig, { ...PARKED, turret: (turn * Math.PI) / 6 });
      const barrel = bent(geometry, bones).filter(({ bone }) => bone === GUN);
      const lowest = Math.min(...barrel.map(({ y }) => y));
      const reach = new THREE.Box2().setFromPoints(
        barrel.map(({ x, z }) => new THREE.Vector2(x, z)),
      );
      for (let i = 0; i < hull.count; i++) {
        const at = new THREE.Vector2(hull.getX(i), hull.getZ(i));
        // The box is much larger than the barrel when that points across.
        if (turn % 3 === 0 && reach.containsPoint(at)) expect(hull.getY(i)).toBeLessThan(lowest);
      }
    }
  },
);

/** The middles of the links of a run, or of whatever comes in pieces of so many points. */
const linksOf = (shape: THREE.BufferGeometry, each: number) => {
  const at = shape.getAttribute("position");
  return Array.from({ length: at.count / each }, (_, k) => {
    const middle = new THREE.Vector3();
    for (let i = 0; i < each; i++) {
      middle.add(new THREE.Vector3().fromBufferAttribute(at, k * each + i));
    }
    return middle.divideScalar(each);
  });
};

test.each(["roadheader", "charge_thrower", "rod_gun", "scrap_thrower", "excavator"] as const)(
  "the links of the %s follow each other all the way round",
  async (name) => {
    const shapes = await loadShapes(name);
    const rig: Rig = MACHINES[name];
    if (!rig.tracks) throw new Error("it has no tracks");
    const link = linkOf(rig.tracks);
    // Almost one link further, each run ends where the next one begins.
    const bones = new Float32Array(bonesIn(rig) * NUMBERS_PER_BONE);
    bend(bones, 0, rig, { ...PARKED, rolled: link * 0.9999 });
    for (const side of [0, 4]) {
      const runs = [0, 1, 2, 3].map((run) => {
        const shape = shapes.get(`track ${side + run}`);
        if (!shape) throw new Error("no such run");
        const bone = boneNamed(rig, `track ${side + run}`) ?? 0;
        // Four corners of four faces.
        return linksOf(shape, 16).map((at) => ({
          now: at,
          moved: new THREE.Vector3(...carry(bones, bone, [at.x, at.y, at.z])),
        }));
      });
      runs.forEach((run, i) => {
        const ahead = runs[(i + 1) % 4] ?? [];
        const places = [...run, ...ahead].map(({ now }) => now);
        for (const { moved } of run) {
          const nearest = Math.min(...places.map((place) => place.distanceTo(moved)));
          expect(nearest).toBeLessThan(0.08);
        }
      });
    }
  },
);

test("the drum of the roadheader is round, with its picks in regular steps", async () => {
  const shapes = await loadShapes("roadheader");
  const [, y, z] = MACHINES.roadheader.arm.drum;
  const at = shapes.get("drum")?.getAttribute("position") as THREE.BufferAttribute;
  const out = Array.from({ length: at.count }, (_, i) => ({
    radius: Math.hypot(at.getY(i) - y, at.getZ(i) - z),
    turn: Math.atan2(at.getZ(i) - z, at.getY(i) - y),
  }));
  const most = Math.max(...out.map(({ radius }) => radius));
  const tips = out.filter(({ radius }) => radius > most - 0.01).map(({ turn }) => turn);
  // How far each is from the last of sixteen marks.
  const steps = new Set(tips.map((turn) => (((turn * 8) / Math.PI + 16) % 1).toFixed(1)));
  expect(new Set(tips.map((turn) => turn.toFixed(2))).size).toBeGreaterThan(14);
  expect(steps.size).toBe(1);
  // Neither at rest nor at work does it touch the ground.
  expect(most).toBeLessThan(0.98);
});
