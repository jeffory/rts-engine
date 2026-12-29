import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import { AtHand, type Walls } from "./at-hand.ts";

const [MAN, TANK] = [0, 1];
const KINDS = [
  { radius_cm: 30, steers: false },
  { radius_cm: 200, steers: true },
];
const WALLS: Walls = { owner: 1, x: 20, z: 0, heading: 0, wide: 3, deep: 1, high: 5 };

/** Everybody by kind, owner and place. */
const frameOf = (...all: [kind: number, owner: number, x: number, z: number][]): Frame => ({
  count: all.length,
  ids: Int32Array.from(all, (_, i) => i),
  unitIds: Int32Array.from(all, (_, i) => i),
  packed: Int32Array.from(all, ([kind, owner]) => kind | (owner << 16)),
  state: new Int32Array(all.length),
  x: Float32Array.from(all, ([, , x]) => x),
  z: Float32Array.from(all, ([, , , z]) => z),
  heading: new Float32Array(all.length),
  aim: new Float32Array(all.length),
  learned: new Map(),
});
const atHand = (...walls: Walls[]) =>
  new AtHand(
    () => KINDS,
    () => walls,
  );

describe("what is at hand for those who strike", () => {
  test("is the nearest enemy, up to its edge", () => {
    const frame = frameOf([MAN, 0, 0, 0], [MAN, 0, 1, 0], [MAN, 1, 0, 8], [TANK, 1, 0, -9]);
    expect(atHand().nearest(frame, 0)).toBeCloseTo(7);
    expect(atHand().nearest(frameOf([MAN, 0, 0, 0], [MAN, 0, 1, 0]), 0)).toBeUndefined();
  });

  test("are the walls of an enemy, wherever they are nearest", () => {
    const frame = frameOf([MAN, 0, 14, 0.5]);
    expect(atHand(WALLS).nearest(frame, 0)).toBeCloseTo(3);
    expect(atHand({ ...WALLS, heading: Math.PI / 2 }).nearest(frame, 0)).toBeCloseTo(5);
    expect(atHand({ ...WALLS, owner: 0 }).nearest(frame, 0)).toBeUndefined();
  });

  test("is nothing further away than anybody has to prepare for", () => {
    expect(atHand().nearest(frameOf([MAN, 0, 0, 0], [MAN, 1, 0, 30]), 0)).toBeUndefined();
  });

  test("can be asked for further away, by those who throw", () => {
    const frame = frameOf([MAN, 0, 0, 0], [MAN, 1, 0, 30], [TANK, 1, 0, -50]);
    expect(atHand().nearest(frame, 0, 60)).toBeCloseTo(29.7);
    expect(atHand().nearest(frame, 0, 29)).toBeUndefined();
  });

  test("is struck on the deck if it is a vehicle, not far in from its edge", () => {
    const struck = atHand().struck(frameOf([MAN, 0, 0, 0], [TANK, 1, 0, -4]), 0, 0, 0, -4);
    expect(struck.high).toBeGreaterThan(1.3);
    expect(struck.away).toBeGreaterThan(2);
    expect(struck.away).toBeLessThan(3.4);
  });

  test("is struck on the ground if it is somebody small", () => {
    const struck = atHand().struck(frameOf([MAN, 0, 0, 0], [MAN, 1, 0, -2]), 0, 0, 0, -2);
    expect(struck.high).toBeLessThan(0.4);
    expect(struck.away).toBeCloseTo(2);
  });

  test("is the face of a high wall, and the top of a low one", () => {
    const frame = frameOf([MAN, 0, 14.5, 0]);
    // What the simulation names is a point in front of the wall.
    const high = atHand(WALLS).struck(frame, 14.5, 0, 16.3, 0);
    expect(high.away).toBeLessThan(2.5);
    expect(high.high).toBeGreaterThan(1);
    const low = atHand({ ...WALLS, high: 1.8 }).struck(frame, 14.5, 0, 16.3, 0);
    expect(low.away).toBeGreaterThan(2.5);
    expect(low.high).toBeCloseTo(1.8);
  });
});
