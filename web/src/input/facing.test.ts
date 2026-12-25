import { describe, expect, test } from "vitest";
import { type FacingTarget, facing, type Ground, headingTo } from "./facing.ts";

/** Ten pixels are a metre, and the camera is `x` metres further east. */
function flat(camera: { x: number }): FacingTarget {
  return {
    onPage: (x, z) => ({ x: (x - camera.x) * 10, y: z * 10 }),
    groundPast: (_, x, y) => ({ x: x / 10 + camera.x, z: y / 10 }),
  };
}

const FROM: Ground = { x: 20, z: 20 };

describe("facing", () => {
  test("a drag points from where it began to the mouse", () => {
    const target = flat({ x: 0 });
    expect(facing(target, FROM, { x: 300, y: 200 })).toEqual({ x: 30, z: 20 });
  });

  test("close to where it began there is no direction", () => {
    const target = flat({ x: 0 });
    expect(facing(target, FROM, { x: 210, y: 208 })).toBeUndefined();
    expect(facing(target, FROM, { x: 200, y: 217 })).toBeDefined();
  });

  test("it keeps to the point on the ground when the camera moves", () => {
    const camera = { x: 0 };
    const target = flat(camera);
    const mouse = { x: 200, y: 200 };
    expect(facing(target, FROM, mouse)).toBeUndefined();
    camera.x = 5;
    expect(facing(target, FROM, mouse)).toEqual({ x: 25, z: 20 });
  });

  test("headings go clockwise from north", () => {
    expect(headingTo(FROM, { x: 20, z: 10 })).toBeCloseTo(0);
    expect(headingTo(FROM, { x: 30, z: 20 })).toBeCloseTo(Math.PI / 2);
    expect(headingTo(FROM, { x: 10, z: 20 })).toBeCloseTo(-Math.PI / 2);
  });
});
