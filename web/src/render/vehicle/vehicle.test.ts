import { expect, test } from "vitest";
import type { Situation } from "../figures.ts";
import type { Spot } from "../joints.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { carry } from "../testing.ts";
import { BONES, GUN, HULL, type Rig, TURRET } from "./rig.ts";
import { bend, type Pose, recoil, Vehicle } from "./vehicle.ts";

const RIG: Rig = { ring: [0, 2, 0.5], muzzle: [0, 2.3, -2.5], kick: 0.4 };

function around(heading: number, aim: number): Situation {
  const calm = { suppressed: false, pinned: false, working: false, dugIn: false };
  return { ...calm, heading, aim, ground: () => 0 };
}

function carried(pose: Pose, bone: number, point: Spot, rig: Rig | undefined = RIG) {
  const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(bones, 0, rig, pose);
  return carry(bones, bone, point).map((v) => Math.round(v * 1000) / 1000 + 0);
}

test("the turret turns about its ring and takes the gun with it", () => {
  const right = { turret: Math.PI / 2, recoil: 0 };
  // Three metres ahead of the ring becomes three metres to the right of it.
  expect(carried(right, GUN, RIG.muzzle)).toEqual([3, 2.3, 0.5]);
  expect(carried(right, TURRET, RIG.ring)).toEqual(RIG.ring);
  expect(carried(right, HULL, [1, 1, -2])).toEqual([1, 1, -2]);
});

test("a shot throws the gun back along itself, whichever way it points", () => {
  expect(carried({ turret: 0, recoil: 1 }, GUN, RIG.muzzle)).toEqual([0, 2.3, -2.1]);
  expect(carried({ turret: Math.PI / 2, recoil: 1 }, GUN, RIG.muzzle)).toEqual([2.6, 2.3, 0.5]);
  expect(carried({ turret: 0, recoil: 1 }, TURRET, [0, 2.3, -1])).toEqual([0, 2.3, -1]);
});

test("a vehicle without a turret stays in one piece", () => {
  const pose = { turret: 1, recoil: 1 };
  for (const bone of [HULL, TURRET, GUN]) {
    const bones = new Float32Array(BONES * NUMBERS_PER_BONE);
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
  expect(tank.pose()).toEqual({ turret: 1.5, recoil: 0 });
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
  expect(pose()).toEqual({ turret: 0.7, recoil: 0 });
});
