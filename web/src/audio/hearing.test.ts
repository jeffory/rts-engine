import * as THREE from "three";
import { describe, expect, test } from "vitest";
import { Ear } from "./hearing.ts";

const POSE = { x: 100, z: 100, distance: 60, heading: 0, pitch: 45 };
/** Of the lens in the game, on a wide screen. */
const SPREAD = Math.tan((17 * Math.PI) / 180) * (16 / 9);

const ear = (pose: Partial<typeof POSE> = {}): Ear => {
  const made = new Ear();
  made.aim({ ...POSE, ...pose }, SPREAD);
  return made;
};
const at = (x: number, z: number, pose: Partial<typeof POSE> = {}) => {
  const made = ear(pose);
  made.listen(x, z);
  const { gain, pan, away, cutoff } = made;
  return { gain, pan, away, cutoff };
};

/** Where the lens itself puts a point on the ground, from -1 at the left edge to 1. */
function onScreen(x: number, z: number, pose: typeof POSE): number {
  const lens = new THREE.PerspectiveCamera(34, 16 / 9, 1, 900);
  const [h, p] = [(pose.heading * Math.PI) / 180, (pose.pitch * Math.PI) / 180];
  const flat = Math.cos(p) * pose.distance;
  lens.position.set(
    pose.x + Math.sin(h) * flat,
    Math.sin(p) * pose.distance,
    pose.z + Math.cos(h) * flat,
  );
  lens.lookAt(pose.x, 0, pose.z);
  lens.updateMatrixWorld();
  return new THREE.Vector3(x, 0, z).project(lens).x;
}

describe("Ear", () => {
  test("what happens where the camera looks is the loudest", () => {
    const gains = [0, 20, 50, 100].map((off) => at(100, 100 - off).gain);
    expect(gains).toEqual([...gains].sort((a, b) => b - a));
    expect(new Set(gains).size).toBe(4);
  });

  test("zooming out makes the same place quieter", () => {
    const [near, middle, far] = [14, 60, 120].map((distance) => at(100, 100, { distance }).gain);
    expect(near).toBe(1);
    expect(middle).toBeGreaterThan(0.35);
    expect(middle).toBeLessThan(0.75);
    expect(far).toBeGreaterThan(0.12);
    expect(far).toBeLessThan(middle ?? 0);
  });

  test("what is far off the screen is not heard at all", () => {
    expect(ear().listen(100, 400)).toBe(false);
    expect(at(100, 400).gain).toBe(0);
    expect(ear().listen(110, 90)).toBe(true);
  });

  test("a sound comes from the side of the screen where it happens, however the camera is turned", () => {
    for (const heading of [0, 90, 200, -35]) {
      const pose = { ...POSE, heading };
      for (const [x, z] of [
        [90, 95],
        [112, 100],
        [100, 80],
        [105, 121],
      ] as const) {
        const [pan, seen] = [at(x, z, pose).pan, onScreen(x, z, pose)];
        expect(pan).toBeCloseTo(0.75 * Math.max(-1, Math.min(1, seen)), 2);
      }
    }
  });

  test("even beside the screen a sound is never in one ear only", () => {
    expect(at(160, 100).pan).toBeLessThanOrEqual(0.8);
    expect(at(40, 100).pan).toBeGreaterThanOrEqual(-0.8);
    // Behind the camera as well.
    expect(Math.abs(at(101, 190).pan)).toBeLessThanOrEqual(0.8);
  });

  test("the air swallows the high notes of what is far away", () => {
    const [near, far] = [at(100, 100, { distance: 14 }), at(100, 0, { distance: 100 })];
    expect(near.cutoff).toBeGreaterThan(15_000);
    expect(far.cutoff).toBeLessThan(6_000);
    expect(far.cutoff).toBeGreaterThan(1_000);
  });
});
