import { describe, expect, test } from "vitest";
import { Gun } from "../../sim/snapshot.ts";
import type { Situation } from "../figures.ts";
import { NUMBERS_PER_BONE } from "../joints.ts";
import { bent } from "../testing.ts";
import { BODY, BONES, bend, Drone, FEET, giveJoints, type Pose } from "./drone.ts";
import { drawDrone } from "./model.ts";

const { geometry } = drawDrone();
giveJoints(geometry);

const LEVEL: Situation = {
  heading: 0,
  aim: 0,
  suppressed: false,
  pinned: false,
  working: false,
  dugIn: false,
  gun: Gun.packed,
  gunUp: 0,
  rests: false,
  ground: () => 0,
};

/** Where the points are that some bones carry, in a pose. */
function points(pose: Pose, ...bones: number[]) {
  const numbers = new Float32Array(BONES * NUMBERS_PER_BONE);
  bend(numbers, 0, pose);
  return bent(geometry, numbers).filter(({ bone }) => bones.includes(bone));
}
const lowest = (pose: Pose, bone: number) => Math.min(...points(pose, bone).map(({ y }) => y));
const middle = (pose: Pose, bone: number) => {
  const all = points(pose, bone).map(({ z }) => z);
  return (Math.min(...all) + Math.max(...all)) / 2;
};

/** A drone that has walked ahead for a second, at some metres per second. */
function walking(speed: number): Drone {
  const drone = new Drone(3);
  for (let i = 0; i < 60; i++) drone.advance(speed / 60, LEVEL, 1 / 60);
  return drone;
}

describe("The drone", () => {
  test("stands on four feet, with a lid for the colour of its army", () => {
    const pose = new Drone(1).pose();
    for (const foot of FEET) expect(lowest(pose, foot)).toBeCloseTo(0, 2);
    const body = points(pose, BODY).map(({ y }) => y);
    expect(Math.min(...body)).toBeGreaterThan(0.3);
    expect(Math.max(...body)).toBeLessThan(1.1);
  });

  test("two feet that are across from each other carry it at any time", () => {
    const drone = walking(3.8);
    for (let i = 0; i < 40; i++) {
      drone.advance(3.8 / 60, LEVEL, 1 / 60);
      const down = FEET.map((foot) => lowest(drone.pose(), foot) < 0.005);
      expect((down[0] && down[3]) || (down[1] && down[2])).toBe(true);
      expect(Math.min(...FEET.map((foot) => lowest(drone.pose(), foot)))).toBeGreaterThan(-0.005);
    }
  });

  test("a foot on the ground stays where it is", () => {
    const drone = walking(3.8);
    const by = 3.8 / 120;
    let checked = 0;
    for (let i = 0; i < 60; i++) {
      const before = drone.pose();
      drone.advance(by, LEVEL, 1 / 120);
      const after = drone.pose();
      for (const foot of FEET) {
        if (lowest(before, foot) > 0.001 || lowest(after, foot) > 0.001) continue;
        // Ahead is -z, so the foot falls back by as much as the drone goes ahead.
        expect(middle(after, foot) - middle(before, foot)).toBeCloseTo(by, 2);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(60);
  });

  test("it stops with its feet below it", () => {
    const drone = walking(3.8);
    for (let i = 0; i < 40; i++) drone.advance(0, LEVEL, 1 / 60);
    const still = new Drone(3).pose();
    for (const foot of FEET) {
      expect(middle(drone.pose(), foot)).toBeCloseTo(middle(still, foot), 2);
      expect(lowest(drone.pose(), foot)).toBeCloseTo(0, 2);
    }
    expect(drone.doing).toBe("stands by");
  });

  test("it shuts down by sinking onto its belly, and not into the ground", () => {
    const falls = walking(3.8).die(LEVEL);
    expect(lowest(falls(0), BODY)).toBeGreaterThan(0.3);
    const down = lowest(falls(2), BODY);
    expect(down).toBeGreaterThan(-0.05);
    expect(down).toBeLessThan(0.2);
    for (const foot of FEET) expect(lowest(falls(2), foot)).toBeCloseTo(0, 1);
  });
});
