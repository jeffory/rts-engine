import { expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import type { Spot } from "../joints.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { carry } from "../testing.ts";
import {
  ARM,
  boneNamed,
  bonesIn,
  DISH,
  DRUM,
  GUN,
  HULL,
  linkOf,
  type Rig,
  TURRET,
  WHEELS,
} from "./rig.ts";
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
const PARKED: Pose = { turret: 0, recoil: 0, rolled: 0, curve: 0, swung: 0, up: 0 };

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

test("a raised gun is thrown back along itself as well", () => {
  const raised: Rig = { ...RIG, along: [0, 0.6, -0.8] };
  const at = (pose: Partial<Pose>) => carried(pose, GUN, RIG.muzzle, raised);
  expect(at({ recoil: 1 })).toEqual([0, 2.06, -2.18]);
  expect(at({ recoil: 1, turret: Math.PI / 2 })).toEqual([2.68, 2.06, 0.5]);
});

test("a dish goes on turning with the turret below it, and stops on a wreck", () => {
  const rig: Rig = { ...RIG, dish: [0, 3, 1] };
  const car = new Vehicle(rig);
  car.advance(0, around(0, 0), 0.5);
  const { swept = 0 } = car.pose();
  expect(swept).toBeGreaterThan(0.5);
  car.advance(0, around(0, 0), 0.5);
  expect(car.pose().swept).toBeCloseTo(2 * swept);
  expect(car.die()(9).swept).toBeCloseTo(2 * swept);
  // Its axis goes round with the turret, half a metre behind the ring.
  expect(carried({ turret: Math.PI / 2, swept: 1 }, DISH, [0, 3, 1], rig)).toEqual([-0.5, 3, 0.5]);
  expect(new Vehicle(RIG).pose().swept).toBeUndefined();
});

test("barrels take turns", () => {
  const car = new Vehicle();
  const used = [0, 1, 2].map(() => {
    car.fire();
    return car.barrel;
  });
  expect(used).toEqual([0, 1, 2]);
  // What is struck by hand needs no barrel.
  car.fire(0, { away: 4, high: 1 });
  expect(car.barrel).toBe(2);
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
  expect(pose(1)).toEqual({ ...PARKED, turret: 0.7 });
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

const ARM_RIG = { joint: [0, 1.5, -1], drum: [0, 1.5, -4], raised: 0.3 } as const;
const CUTTER: Rig = { ...RIG, wheels: [], arm: ARM_RIG };
const run = (one: Vehicle, seconds: number, around: Situation) => {
  for (let i = 0; i < seconds * 20; i++) one.advance(0, around, 0.05);
};
/** Where the middle of the drum is. */
const drumOf = (one: Vehicle) => carried(one.pose(), DRUM, ARM_RIG.drum, CUTTER);

test("a cutter lowers its turning drum onto what it strikes, and its gun does not kick", () => {
  const header = new Vehicle(CUTTER);
  header.advance(0, around(0, 0), 0.05);
  expect(header.pose().spun).toBe(0);
  const [, rest = 0] = drumOf(header);
  // At rest it is held up in front.
  expect(rest).toBeCloseTo(1.5 + 3 * Math.sin(0.3), 2);
  header.fire(0, { away: 4, high: 1.6 });
  run(header, 1, around(0, 0));
  expect(header.doing).toBe("cuts");
  expect(header.pose().recoil).toBe(0);
  expect(header.pose().spun).toBeGreaterThan(5);
  const [x, tank = 0] = drumOf(header);
  // It goes up and down only, as the whole machine turns to what it strikes.
  expect(x).toBe(0);
  expect(tank).toBeLessThan(1.7);
  expect(tank).toBeGreaterThan(1.1);
  header.fire(0, { away: 4, high: 0.15 });
  run(header, 1, around(0, 0));
  // Somebody on foot is lower, but it does not go into the ground.
  expect(drumOf(header)[1]).toBeLessThan(tank);
  expect(drumOf(header)[1]).toBeGreaterThan(0.75);
  // Nothing is left to cut, and it comes to rest.
  run(header, 4, around(0, 0));
  expect(drumOf(header)[1]).toBeCloseTo(rest, 2);
  expect(header.doing).toBe("stands by");
});

test("each blow drives the drum further down for a moment", () => {
  const header = new Vehicle(CUTTER);
  const heights: number[] = [];
  for (let i = 0; i < 28 * 3; i++) {
    // As often as the rules let it strike.
    if (i % 28 === 0) header.fire(0, { away: 4, high: 1.6 });
    header.advance(0, around(0, 0), 0.05);
    if (i >= 28) heights.push(drumOf(header)[1] ?? 0);
  }
  expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(0.12);
});

test("a cutter gets ready as soon as an enemy is close enough", () => {
  const header = new Vehicle(CUTTER);
  run(header, 1, { ...around(0, 0), prey: 9 });
  expect(header.pose().spun).toBe(0);
  run(header, 1, { ...around(0, 0), prey: 4 });
  expect(header.pose().spun).toBeGreaterThan(3);
  expect(header.doing).toBe("stands by");
});

test("the arm of a wrecked cutter falls", () => {
  const header = new Vehicle(CUTTER);
  header.advance(0, around(0, 0), 0.05);
  const pose = header.die();
  const height = (age: number) => carried(pose(age), DRUM, ARM_RIG.drum, CUTTER)[1] ?? 0;
  expect(height(0)).toBeGreaterThan(height(0.2));
  expect(height(0.2)).toBeGreaterThan(height(3));
  expect(height(3)).toBe(height(9));
  expect(height(9)).toBeGreaterThan(0.75);
});

test("the drum turns forwards at its top", () => {
  const level = { ...ARM_RIG, raised: 0 };
  const top = (spun: number) => carried({ spun }, DRUM, [0, 2, -4], { ...CUTTER, arm: level });
  expect(top(0.1)[2]).toBeLessThan(-4);
  expect(top(Math.PI)).toEqual([0, 1, -4]);
  // One without an arm has nothing of this.
  expect(new Vehicle().pose()).toEqual(PARKED);
});

const TRACKS = { half: 1.2, high: 0.4, front: -2, rear: 2, radius: 0.35, around: 4 };
const CRAWLER: Rig = { ...RIG, wheels: [], tracks: TRACKS };
/** A point on one of the runs: bottom, back, top and front, first on the left and then on the right. */
const onRun = (run: number, changes: Partial<Pose>, point: Spot) =>
  carried(changes, boneNamed(CRAWLER, `track ${run}`) ?? 0, point, CRAWLER);

test("the links on the ground stay where they are while the machine drives over them", () => {
  const link = linkOf(TRACKS);
  expect(onRun(0, { rolled: 0.1 }, [-1.2, 0.05, 0])[2]).toBeCloseTo(0.1, 3);
  expect(onRun(2, { rolled: 0.1 }, [-1.2, 0.75, 0])[2]).toBeCloseTo(-0.1, 3);
  // At the back they go up, and at the front they come down.
  expect(onRun(1, { rolled: 0.1 }, [-1.2, 0.4, 2.35])[1]).toBeGreaterThan(0.45);
  expect(onRun(3, { rolled: 0.1 }, [-1.2, 0.4, -2.35])[1]).toBeLessThan(0.35);
  // One link further everything looks the same, and it begins again.
  expect(onRun(0, { rolled: link + 0.1 }, [-1.2, 0.05, 0])[2]).toBeCloseTo(0.1, 3);
  expect(onRun(0, { rolled: -0.1 }, [-1.2, 0.05, 0])[2]).toBeCloseTo(link - 0.1, 3);
});

test("the tracks run against each other where it turns on the spot", () => {
  const digger = new Vehicle();
  digger.advance(0, around(0, 0), 0.05);
  // To the right, for 0.1 m at each track.
  digger.advance(0, around(0.1 / 1.2, 0), 0.05);
  const pose = digger.pose();
  expect(onRun(0, pose, [-1.2, 0.05, 0])[2]).toBeCloseTo(0.1, 2);
  expect(onRun(4, pose, [1.2, 0.05, 0])[2]).toBeCloseTo(linkOf(TRACKS) - 0.1, 2);
});

const THROWER: Rig = {
  ...RIG,
  wheels: [],
  mount: { joint: [0, 1, 0], along: [0, 0.6, -0.8], packed: 0.4 },
  legs: [{ joint: [0.5, 1, -0.5], packed: 0.7 }],
};

test("a thrower raises its tube and lets its legs down while it is set up", () => {
  const foot: Spot = [0.5, 0, -2];
  const leg = boneNamed(THROWER, "leg 0") ?? 0;
  expect(carried({ up: 1 }, leg, foot, THROWER)).toEqual(foot);
  expect(carried({ up: 0 }, leg, foot, THROWER)[1]).toBeGreaterThan(0.6);
  const mouth: Spot = [0, 2.2, -1.6];
  expect(carried({ up: 1 }, GUN, mouth, THROWER)).toEqual(mouth);
  expect(carried({ up: 0 }, GUN, mouth, THROWER)[1]).toBeLessThan(1.8);
  // It is thrown back along itself, and what holds it stays.
  const [, y = 0, z = 0] = carried({ up: 1, recoil: 1 }, GUN, mouth, THROWER);
  expect(y).toBeCloseTo(2.2 - 0.6 * RIG.kick, 3);
  expect(z).toBeCloseTo(-1.6 + 0.8 * RIG.kick, 3);
  expect(carried({ up: 1, recoil: 1 }, ARM, mouth, THROWER)).toEqual(mouth);
  const one = new Vehicle();
  one.advance(0, { ...around(0, 0), gunUp: 0.4 }, 0.05);
  expect(one.pose().up).toBe(0.4);
});
