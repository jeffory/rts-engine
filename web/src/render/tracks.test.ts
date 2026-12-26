import { describe, expect, test } from "vitest";
import { Surface, type TerrainField } from "../terrain/field.ts";
import { explode, simulate } from "../terrain/testing.ts";
import { lie, type Rest, type Ride, settle } from "./tracks.ts";

const TANK = { length: 5.2, apart: 2.1 };
const EAST = Math.PI / 2;
/** One frame at 60 frames a second, and a tank's way in it on a bank. */
const FRAME = 1 / 60;
const STRIDE = 3.2 * FRAME;

type Height = (x: number, z: number) => number;
const on = (height: Height, heading: number, x: number, z: number) =>
  lie({ bridged: height, heightAt: height }, TANK, heading, x, z);

/** Drives straight ahead and says how it lies in every frame, as it is drawn. */
function drive(
  field: TerrainField,
  heading: number,
  from: readonly [number, number],
  metres: number,
) {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  const now = lie(field, TANK, heading, from[0], from[1]);
  const frames: (Rest & { x: number; z: number })[] = [];
  for (let gone = 0; gone <= metres; gone += STRIDE) {
    const [x, z] = [from[0] + gone * sin, from[1] - gone * cos];
    settle(now, lie(field, TANK, heading, x, z), STRIDE, FRAME);
    frames.push({ ...now, x, z });
  }
  return frames;
}

/** How far the flat part of its tracks is over the ground, at the lowest place. */
function room(field: TerrainField, heading: number, { x, z, y, climb, bank }: Rest & Spot): number {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  let least = Number.POSITIVE_INFINITY;
  for (const right of [-1.05, 1.05]) {
    for (let ahead = -1.6; ahead <= 1.6; ahead += 0.2) {
      const [px, pz] = [x + right * cos + ahead * sin, z + right * sin - ahead * cos];
      least = Math.min(least, y + climb * ahead + bank * right - field.heightAt(px, pz));
    }
  }
  return least;
}
interface Spot {
  x: number;
  z: number;
}

/** The largest change from one frame to the next. */
const largest = (values: number[]) =>
  Math.max(...values.slice(1).map((value, i) => Math.abs(value - (values[i] ?? 0))));

/** Nothing jumps, and it is neither in the ground nor in the air. */
function expectSmooth(field: TerrainField, heading: number, frames: (Rest & Spot)[]): void {
  expect(largest(frames.map((f) => f.y))).toBeLessThan(0.05);
  // In metres up for each metre. This is about one degree.
  expect(largest(frames.map((f) => f.climb))).toBeLessThan(0.02);
  expect(largest(frames.map((f) => f.bank))).toBeLessThan(0.02);
  for (const frame of frames) {
    const over = room(field, heading, frame);
    expect(over).toBeGreaterThan(-0.2);
    expect(over).toBeLessThan(0.2);
  }
}

describe("something on tracks", () => {
  test("lies along a slope", () => {
    const ahead = on((x) => 0.3 * x, EAST, 5, 5);
    expect(ahead.y).toBeCloseTo(1.5, 1);
    expect(ahead.climb).toBeCloseTo(0.3, 5);
    expect(ahead.bank).toBeCloseTo(0, 5);
    const across = on((x) => 0.3 * x, 0, 5, 5);
    expect(across.climb).toBeCloseTo(0, 5);
    expect(across.bank).toBeCloseTo(0.3, 5);
  });

  test("lies on the highest points and not on the average", () => {
    const bump = on((x) => (Math.abs(x - 5) < 0.4 ? 0.3 : 0), EAST, 5, 5);
    expect(bump.y).toBeGreaterThan(0.2);
    const gap = on((x) => (Math.abs(x - 5) < 1.1 ? -1.6 : 0), EAST, 5, 5);
    expect(gap.y).toBeCloseTo(0, 2);
    expect(gap.climb).toBeCloseTo(0, 2);
  });

  test("does not stand up against walls and buildings", async () => {
    const structures = [{ player: 0, kind: "hut", at_cm: [4800, 4800], towards_cm: [4800, 0] }];
    const { field } = await simulate({ size_m: 96 }, { structures });
    for (const wall of [30, 31, 32]) {
      const cell = field.index(wall, 48);
      [field.surface[cell], field.height[cell]] = [Surface.Masonry, 300];
    }
    for (const x of [31.5, 48]) {
      for (const z of [51, 51.6, 52]) {
        expect(lie(field, TANK, 0, x, z)).toEqual({ y: 0, climb: 0, bank: 0 });
      }
    }
  });

  // The rows of cells are two and three wide in the first two.
  test.each([
    ["straight across", 48, 48, 0],
    ["straight across a wide one", 48.5, 48.5, 0],
    ["at 30 degrees", 48.5, 48.5, 0.52],
    ["at 60 degrees", 48.5, 48.5, 1.05],
    ["across one that runs at an angle", 38, 58, 0],
    ["at an angle across that one", 38, 58, 0.6],
  ])("goes over a trench, %s", async (_, west, east, heading) => {
    const trenches = [
      [
        [1000, west * 100],
        [8600, east * 100],
      ],
    ];
    const { field } = await simulate({ size_m: 96, trenches });
    const from = [48 - 11 * Math.tan(heading), 59] as const;
    const frames = drive(field, heading, from, 22 / Math.cos(heading));
    expectSmooth(field, heading, frames);
    // Up onto the banks, which are 70 cm high, level across, and down again.
    const over = frames.filter(({ x, z }) => field.heightAt(x, z) < -1.5);
    expect(over.length).toBeGreaterThan(20);
    for (const { y } of over) {
      expect(y).toBeGreaterThan(0.6);
      expect(y).toBeLessThan(0.8);
    }
    expect(Math.max(...frames.map((f) => Math.abs(f.climb)))).toBeLessThan(0.3);
    expect(frames.at(-1)?.y).toBeCloseTo(0, 1);
  });

  test("dips its nose into a trench, is thrown up on the far bank, and soon lies still", async () => {
    const trenches = [
      [
        [1000, 4800],
        [8600, 4800],
      ],
    ];
    const { field } = await simulate({ size_m: 96, trenches });
    const frames = drive(field, 0, [48, 59], 26);
    const tilt = (from: number, to: number) =>
      frames.filter(({ z }) => z <= from && z > to).map((f) => f.climb);
    // The nose drops into the gap before the middle is there, and is thrown up
    // on the other side while the tail drops. 0.07 is four degrees.
    expect(Math.min(...tilt(50, 48))).toBeLessThan(-0.07);
    expect(Math.max(...tilt(48, 46))).toBeGreaterThan(0.07);
    expect(Math.max(...tilt(35, 33).map(Math.abs))).toBeLessThan(0.003);
  });

  test("drives along the edge of a trench without falling in", async () => {
    const trenches = [
      [
        [1000, 4850],
        [8600, 4850],
      ],
    ];
    const { field } = await simulate({ size_m: 96, trenches });
    for (const z of [44, 45, 46, 46.8, 47.5, 48.5]) {
      const frames = drive(field, EAST, [20, z], 50);
      for (const { y, bank } of frames) {
        expect(y).toBeGreaterThan(-0.05);
        expect(Math.abs(bank)).toBeLessThan(0.36);
      }
      expect(largest(frames.map((f) => f.y))).toBeLessThan(0.05);
    }
  });

  test("goes down into a crater larger than itself, and over small ones", async () => {
    const { sim, field } = await simulate({ size_m: 96 });
    explode(sim, 48, 48, 9, 2);
    explode(sim, 20, 48, 1.8, 0.6);
    field.apply(sim.terrain() ?? new ArrayBuffer(0));
    const large = drive(field, 0, [48, 64], 32);
    expectSmooth(field, 0, large);
    expect(Math.min(...large.map((f) => f.y))).toBeLessThan(-1.6);
    const small = drive(field, 0, [20, 58], 20);
    expectSmooth(field, 0, small);
    expect(Math.min(...small.map((f) => f.y))).toBeGreaterThan(-0.3);
  });

  test("goes on rocking after a frame in which no time went by", () => {
    const to = { y: 0, climb: 0.1, bank: 0 };
    const [now, other]: [Ride, Ride] = [
      { y: 0, climb: 0, bank: 0 },
      { y: 0, climb: 0, bank: 0 },
    ];
    for (let i = 0; i < 12; i++) {
      settle(now, to, 0, FRAME);
      settle(other, to, 0, FRAME);
      settle(other, to, 0, 0);
    }
    expect(other).toEqual(now);
  });

  test("comes down gradually when the ground below it is blown away", () => {
    const now = { y: 0, climb: 0, bank: 0 };
    const to = { y: -2, climb: 0.5, bank: -0.5 };
    settle(now, to, 0, FRAME);
    expect(now.y).toBeLessThan(0);
    expect(now.y).toBeGreaterThan(-0.1);
    expect(now.climb).toBeLessThan(0.02);
    for (let i = 0; i < 120; i++) settle(now, to, 0, FRAME);
    for (const part of ["y", "climb", "bank"] as const) expect(now[part]).toBeCloseTo(to[part], 3);
  });
});
