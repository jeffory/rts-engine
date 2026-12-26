import { beforeEach, describe, expect, test } from "vitest";
import { CameraRig } from "../render/camera.ts";
import { Stage } from "./stage.ts";

const WAITS = { x: 100, z: 120, distance: 50, heading: -10, pitch: 10 };
const BEGINS = { x: 128, z: 134, distance: 74, heading: 0 };

let rig: CameraRig;
let still: boolean;
let stage: Stage;
beforeEach(() => {
  rig = new CameraRig();
  rig.setMap(256);
  still = false;
  stage = new Stage(rig, () => still);
});
/** As many frames as fit in. */
const pass = (seconds: number, look: () => void = () => {}) => {
  for (let t = 0; t < seconds; t += 1 / 60) {
    stage.frame(1 / 60);
    look();
  }
};

describe("the camera while nobody plays", () => {
  test("waits in its place and looks around a little", () => {
    stage.wait(WAITS);
    const seen: number[] = [];
    pass(70, () => seen.push(rig.pose.heading));
    expect(Math.max(...seen)).toBeGreaterThan(-7);
    expect(Math.max(...seen)).toBeLessThan(-4);
    expect(Math.min(...seen)).toBeGreaterThan(-16);
    expect(rig.pose).toMatchObject({ x: 100, z: 120, distance: 50, pitch: 10 });
  });

  test("goes to where the battle begins, and then leaves the camera to the player", async () => {
    stage.wait(WAITS);
    let there = false;
    const way = stage.go(BEGINS).then(() => {
      there = true;
    });
    pass(1);
    await Promise.resolve();
    expect(there).toBe(false);
    pass(2);
    await way;
    expect(rig.pose).toMatchObject(BEGINS);
    expect(rig.pose.pitch, "as steep as the wheel would have it").toBeGreaterThan(40);
    rig.turn(5);
    pass(1);
    expect(rig.goal.heading).toBe(5);
  });

  test("moves nowhere by itself for those who asked for less motion", async () => {
    still = true;
    stage.wait(WAITS);
    pass(20);
    expect(rig.pose).toMatchObject(WAITS);
    const way = stage.go(BEGINS);
    stage.frame(1 / 60);
    await way;
    expect(rig.pose).toMatchObject(BEGINS);
    stage.tryOut(200);
    pass(0.8);
    expect(rig.pose).toMatchObject(BEGINS);
    expect(stage.trying).toBe(false);
  });

  test("shows a speed by going to one side and back", () => {
    rig.jump({ ...BEGINS, heading: 90 });
    const furthest = (percent: number) => {
      let most = 0;
      stage.tryOut(percent);
      pass(1.7, () => {
        most = Math.max(most, Math.abs(rig.pose.z - BEGINS.z));
      });
      return most;
    };
    const usual = furthest(100);
    expect(usual).toBeGreaterThan(10);
    expect(furthest(50)).toBeCloseTo(usual / 2, 0);
    expect(rig.pose).toMatchObject({ ...BEGINS, heading: 90 });
  });
});
