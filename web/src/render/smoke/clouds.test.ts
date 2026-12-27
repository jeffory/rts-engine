import { describe, expect, test } from "vitest";
import type { Cloud } from "../../sim/smoke.ts";
import { Clouds } from "./clouds.ts";

const cloud = (radius: number, more: Partial<Cloud> = {}): Cloud => ({
  x: 20,
  z: 30,
  wide: 4.5,
  radius,
  own: true,
  lands: 0,
  left: 100,
  by: 1,
  ...more,
});

/** Tells it the same radii as the simulation would, a tick at a time. */
function grown(to = 4.5, clouds = new Clouds()) {
  clouds.told([], 1);
  for (let tick = 2, radius = 0; tick < 100; tick++) {
    if (tick % 5 === 0) radius = Math.min(to, radius + 0.5);
    clouds.told([cloud(radius)], tick);
    clouds.advance(0.05);
  }
  return clouds;
}
const only = (clouds: Clouds) => [...clouds.drawn][0];

describe("a cloud on the screen", () => {
  test("spreads evenly, though the simulation says it in steps", () => {
    const clouds = new Clouds();
    clouds.told([], 1);
    clouds.told([cloud(4.5)], 2);
    let before = 0;
    for (let i = 0; i < 25; i++) {
      clouds.advance(0.1);
      const { radius = 0 } = only(clouds) ?? {};
      expect(radius - before).toBeCloseTo(0.18, 5);
      before = radius;
    }
    clouds.advance(0.1);
    expect(only(clouds)?.radius).toBe(4.5);
  });

  test("is there at once in a battle that has gone on without the page", () => {
    const clouds = new Clouds();
    clouds.told([cloud(3)], 500);
    expect(only(clouds)?.radius).toBe(3);
    clouds.told([cloud(4.5, { x: 50 })], 900);
    expect([...clouds.drawn].map(({ x, radius }) => [x, radius])).toEqual([[50, 4.5]]);
  });

  test("is not there while it is in the air", () => {
    const clouds = new Clouds();
    clouds.told([cloud(0, { lands: 20 })], 5);
    clouds.advance(0.05);
    expect(clouds.size).toBe(0);
  });

  test("leaves wisps for a while that hide nothing", () => {
    const clouds = grown();
    let tick = 100;
    for (let radius = 4; radius > 0; radius -= 0.5) {
      for (let i = 0; i < 10; i++) {
        clouds.told([cloud(radius)], tick++);
        clouds.advance(0.05);
      }
    }
    const { radius, wisps } = only(clouds) ?? { radius: 9, wisps: 0 };
    expect(radius).toBeLessThan(1);
    expect(wisps).toBeGreaterThan(0.8);
    clouds.told([], tick);
    clouds.advance(1.1);
    expect(only(clouds)?.radius).toBe(0);
    expect(clouds.near(20, 30, 5)).toBe(false);
    clouds.advance(8);
    clouds.advance(0.1);
    expect(clouds.size).toBe(0);
  });

  test("is gone soon after nobody sees it any more, and leaves nothing", () => {
    const clouds = grown();
    clouds.told([], 101);
    clouds.advance(0.25);
    expect(only(clouds)?.radius).toBeCloseTo(2.25);
    clouds.advance(0.25);
    clouds.advance(0.01);
    expect(clouds.size).toBe(0);
  });

  test("stands still while the battle does", () => {
    const clouds = grown();
    clouds.told([], 101);
    clouds.advance(0);
    expect(only(clouds)?.radius).toBe(4.5);
  });
});

test("somebody is near smoke up to so many metres outside of any of them", () => {
  const clouds = new Clouds();
  clouds.told([cloud(4.5), cloud(4.5, { x: 26 })], 900);
  for (const [x, z] of [
    [20, 30],
    [23, 30],
    [29, 30],
  ] as const) {
    expect(clouds.near(x, z, 0), `${x}`).toBe(true);
  }
  expect(clouds.near(20, 36.5, 1.95)).toBe(false);
  expect(clouds.near(20, 36.5, 2.05)).toBe(true);
  expect(clouds.near(32, 30, 1.45)).toBe(false);
  expect(clouds.near(32, 30, 1.55)).toBe(true);
  // Closer by than that is still outside.
  expect(clouds.near(20, 25, 0)).toBe(false);
});
