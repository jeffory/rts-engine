import { expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import type { Spot } from "../joints.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { carry } from "../testing.ts";
import { bonesIn, DRUM, GUN, HULL, type Rig, TURRET, WHEELS } from "./rig.ts";
import { bend, type Pose, recoil, Vehicle } from "./vehicle.ts";

const RIG: Rig = {
  ring: [0, 2, 0.5],
  muzzle: [0, 2.3, -2.5],
  kick: 0.4,
  wheels: [
    { middle: [1, 0.5, -1], radius: 0.5, steers: true },
    { middle: [1, 0.5, 1], radius: 0.5, steers: false },
  ],
};
const PARKED: Pose = { turret: 0, recoil: 0, rolled: 0, curve: 0 };

function around(heading: number, aim: number): Situation {
  const calm = { suppressed: false, pinned: false, working: false, dugIn: false };
  return { ...calm, heading, aim, gun: Gun.packed, gunUp: 0, rests: false, ground: () => 0 };
}

function carried(changes: Partial<Pose>, bone: number, point: Spot, rig: Rig | undefined = RIG) {
  const bones = new Float32Array(bonesIn(rig) * NUMBERS_PER_BONE);
  bend(bones, 0, rig, { ...PARKED, ...changes });
  return carry(bones, bone, point).map((v) => Math.round(v * 1000) / 1000 + 0);
}

test("the turret turns about its ring and takes the gun with it", () => {
  const right = { turret: Math.PI / 2 };
  // Three metres ahead of the ring becomes three metres to the right of it.
  expect(carried(right, GUN, RIG.muzzle)).toEqual([3, 2.3, 0.5]);
  expect(carried(right, TURRET, RIG.ring)).toEqual(RIG.ring);
  expect(carried(right, HULL, [1, 1, -2])).toEqual([1, 1, -2]);
});

test("a shot throws the gun back along itself, whichever way it points", () => {
  expect(carried({ recoil: 1 }, GUN, RIG.muzzle)).toEqual([0, 2.3, -2.1]);
  expect(carried({ turret: Math.PI / 2, recoil: 1 }, GUN, RIG.muzzle)).toEqual([2.6, 2.3, 0.5]);
  expect(carried({ recoil: 1 }, TURRET, [0, 2.3, -1])).toEqual([0, 2.3, -1]);
});

test("a vehicle without a turret stays in one piece", () => {
  const pose = { ...PARKED, turret: 1, recoil: 1 };
  for (const bone of [HULL, TURRET, GUN]) {
    const bones = new Float32Array(bonesIn(undefined) * NUMBERS_PER_BONE);
    bend(bones, 0, undefined, pose);
    expect(carry(bones, bone, [1, 2, 3])).toEqual([1, 2, 3]);
  }
});

test("the gun jumps back at once and slides forward again", () => {
  expect(recoil(0.05)).toBeCloseTo(1);
  expect(recoil(0.2)).toBeLessThan(recoil(0.1));
  expect(recoil(2)).toBe(0);
});

test("the turret points where the simulation says, however the hull stands", () => {
  const tank = new Vehicle();
  tank.advance(0, around(1, 2.5), 0.05);
  expect(tank.pose()).toEqual({ ...PARKED, turret: 1.5 });
  tank.fire();
  tank.advance(0, around(1, 2.5), 0.05);
  expect(tank.doing).toBe("fires");
  expect(tank.pose().recoil).toBeCloseTo(1);
});

test("a wreck keeps its turret the way it was", () => {
  const tank = new Vehicle();
  tank.advance(0, around(0, 0.7), 0.05);
  const pose = tank.die();
  tank.advance(0, around(0, 0), 0.05);
  expect(pose()).toEqual({ ...PARKED, turret: 0.7 });
});

test("wheels roll as far as the vehicle goes, so they do not slide", () => {
  // Where a tyre touches the ground, it goes back as fast as the hull goes ahead.
  const [, up, z] = carried({ rolled: 0.01 }, WHEELS, [1, 0, -1]);
  expect(z).toBeCloseTo(-1 + 0.01, 3);
  expect(up).toBeCloseTo(0, 3);
  // The top goes forward.
  expect(carried({ rolled: 0.1 }, WHEELS + 1, [1, 1, 1])[2]).toBeLessThan(0.95);
});

/** Drives some way, turning by so much for each metre. */
function driven(car: Vehicle, metres: number, curve: number): number {
  let heading = 1;
  for (let i = 0; i < 60; i++) {
    heading += (curve * metres) / 60;
    car.advance(metres / 60, around(heading, heading), 1 / 60);
  }
  return car.pose().curve;
}

test("front wheels point into the curve, also in reverse, and the others stay straight", () => {
  expect(driven(new Vehicle(), 5, 0.1)).toBeCloseTo(0.1, 2);
  expect(driven(new Vehicle(), -5, 0.1)).toBeCloseTo(0.1, 2);
  // Ahead of the middle of the wheel, which goes to the right.
  expect(carried({ curve: 0.15 }, WHEELS, [1, 0.5, -1.5])[0]).toBeGreaterThan(1.1);
  expect(carried({ curve: 0.15 }, WHEELS + 1, [1, 0.5, 0.5])).toEqual([1, 0.5, 0.5]);
});

test("a parked vehicle leaves its wheels the way they were", () => {
  const car = new Vehicle();
  const curve = driven(car, 5, 0.1);
  for (let i = 0; i < 30; i++) car.advance(0, around(2, 1), 1 / 60);
  expect(car.pose().curve).toBe(curve);
});

test("a cutter turns and swings while it strikes, and its gun does not kick", () => {
  const header = new Vehicle(true);
  header.advance(0, around(0, 0), 0.05);
  expect(header.pose()).toMatchObject({ cuts: 0, spun: 0 });
  header.fire(0, { away: 2, high: 1 });
  for (let i = 0; i < 20; i++) header.advance(0, around(0, 0), 0.05);
  expect(header.doing).toBe("cuts");
  const { cuts, spun = 0, recoil } = header.pose();
  expect([cuts, recoil]).toEqual([1, 0]);
  expect(spun).toBeGreaterThan(5);
  // Nothing is left to cut, and it comes to rest.
  for (let i = 0; i < 40; i++) header.advance(0, around(0, 0), 0.05);
  expect(header.pose().cuts).toBe(0);
  expect(header.doing).toBe("stands by");
  // One without an arm has nothing of this.
  expect(new Vehicle().pose()).toEqual(PARKED);
});

test("the arm of a cutter takes its drum along", () => {
  const rig: Rig = { ...RIG, arm: { joint: [0, 1.5, -1], drum: [0, 1.5, -4] } };
  expect(carried({}, DRUM, [0, 1.5, -4], rig)).toEqual([0, 1.5, -4]);
  // At work it goes down, and to one side.
  const [x = 0, y = 0, z = 0] = carried({ cuts: 1, spun: 5 }, DRUM, [0, 1.5, -4], rig);
  expect(y).toBeLessThan(1.3);
  expect(Math.abs(x)).toBeGreaterThan(0.2);
  expect(z).toBeGreaterThan(-4);
  // Half a turn brings what was on top of it to the bottom.
  const top = carried({ cuts: 0, spun: Math.PI }, DRUM, [0, 2, -4], rig);
  expect(top).toEqual([0, 1, -4]);
});
