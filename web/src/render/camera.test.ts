import { beforeEach, describe, expect, test } from "vitest";
import { CameraRig } from "./camera.ts";

const flat = () => 0;
const still = { right: 0, forward: 0, turn: 0 };
let rig: CameraRig;

beforeEach(() => {
  rig = new CameraRig();
  rig.setMap(256);
  rig.jump({ x: 128, z: 128, distance: 60, heading: 0 });
});

function run(seconds: number, drive = still): void {
  for (let t = 0; t < seconds; t += 1 / 60) rig.advance(1 / 60, drive, flat);
}

describe("CameraRig", () => {
  test("pushes towards the top of the screen whatever way it faces", () => {
    run(1, { ...still, forward: 1 });
    expect(rig.pose.z).toBeLessThan(120);
    expect(rig.pose.x).toBeCloseTo(128);
    rig.jump({ x: 128, z: 128, heading: 90 });
    run(1, { ...still, forward: 1 });
    expect(rig.pose.x).toBeLessThan(120);
    expect(rig.pose.z).toBeCloseTo(128);
  });

  test("pushes right to the right", () => {
    run(1, { ...still, right: 1 });
    expect(rig.pose.x).toBeGreaterThan(136);
    rig.jump({ x: 128, z: 128, heading: 90 });
    run(1, { ...still, right: 1 });
    expect(rig.pose.z).toBeLessThan(120);
  });

  test("goes to a place at once and keeps on zooming", () => {
    rig.zoom(3);
    rig.moveTo(40, 900);
    expect([rig.pose.x, rig.pose.z]).toEqual([40, 256]);
    expect(rig.pose.distance).toBeCloseTo(60);
    run(1);
    expect([rig.pose.x, rig.pose.z]).toEqual([40, 256]);
    expect(rig.pose.distance).toBeGreaterThan(80);
  });

  test("covers the same share of the screen at any zoom", () => {
    const travel = (distance: number) => {
      rig.jump({ x: 128, z: 128, distance });
      run(0.5, { ...still, right: 1 });
      return (rig.pose.x - 128) / distance;
    };
    expect(travel(30)).toBeCloseTo(travel(90), 2);
  });

  test("stays over the map", () => {
    run(20, { ...still, right: 1, forward: 1 });
    expect(rig.pose.x).toBeLessThanOrEqual(256);
    expect(rig.pose.z).toBeGreaterThanOrEqual(0);
  });

  test("zooms within limits and looks more steeply down from further away", () => {
    rig.zoom(-50);
    run(2);
    const near = { ...rig.pose };
    rig.zoom(100);
    run(2);
    expect(near.distance).toBeGreaterThanOrEqual(12);
    expect(rig.pose.distance).toBeLessThanOrEqual(130);
    expect(rig.pose.distance).toBeGreaterThan(near.distance * 4);
    expect(rig.pose.pitch).toBeGreaterThan(near.pitch);
  });

  test("moves smoothly instead of jumping", () => {
    rig.zoom(3);
    const before = rig.pose.distance;
    rig.advance(1 / 60, still, flat);
    const first = rig.pose.distance - before;
    run(1);
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan((rig.pose.distance - before) / 3);
  });

  test("a jump is immediate and its pitch holds until the next zoom", () => {
    rig.jump({ x: 10, distance: 300, pitch: 89 });
    expect(rig.pose).toMatchObject({ x: 10, distance: 300, pitch: 89 });
    run(1);
    expect(rig.pose).toMatchObject({ x: 10, distance: 300, pitch: 89 });
  });

  test("glides to a whole view, and turns the shorter way round", () => {
    rig.jump({ x: 128, z: 128, distance: 60, heading: 350 + 720 });
    const view = { x: 40, z: 50, distance: 90, heading: 20, pitch: 48 };
    rig.glideTo(view);
    expect(rig.pose).toMatchObject({ x: 128, heading: 1070 });
    run(2);
    expect(rig.pose.heading).toBeCloseTo(1100, 1);
    expect(rig.pose.x).toBeCloseTo(40, 1);
    expect(rig.pose.distance).toBeCloseTo(90, 1);
    expect(rig.pose.pitch).toBeCloseTo(48, 1);
  });

  test("says where it is going to, which is what is worth saving", () => {
    rig.glide(20, 30);
    expect(rig.goal).toMatchObject({ x: 20, z: 30, distance: 60 });
    rig.goal.x = 99;
    expect(rig.goal.x).toBe(20);
  });

  test("can be pulled along, which is immediate and ends any glide", () => {
    rig.glide(20, 20);
    rig.pull(3, -4);
    expect(rig.pose).toMatchObject({ x: 131, z: 124 });
    run(1);
    expect(rig.pose).toMatchObject({ x: 131, z: 124 });
    rig.pull(500, 0);
    expect(rig.pose.x).toBe(256);
  });

  test("follows the ground it looks at", () => {
    for (let i = 0; i < 120; i++) rig.advance(1 / 60, still, () => 8);
    expect(rig.groundHeight).toBeCloseTo(8, 1);
  });
});
