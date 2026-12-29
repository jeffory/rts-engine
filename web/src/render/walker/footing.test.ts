import { describe, expect, test } from "vitest";
import type { Foot } from "../gait.ts";
import { Footing } from "./footing.ts";

const FRAME = 1 / 60;
const FLAT = { climb: 0, bank: 0, over: 0 };
/** A trench across the way, from 1 to 3 metres ahead. */
const trench = (_: number, ahead: number) => (ahead > 1 && ahead < 3 ? -1.8 : 0);
const at = (right: number, ahead: number, planted: boolean): Foot & { planted: boolean } => ({
  right,
  ahead,
  planted,
  lift: planted ? 0 : 0.5,
  turn: 0,
});

describe("where the walker finds a hold", () => {
  test("is where its foot comes down, if that is level ground or a slope", () => {
    const footing = new Footing(1);
    for (let i = 0; i < 60; i++) footing.advance([at(2, 2, false)], () => 0, FLAT, 1, FRAME);
    expect(footing.place([at(2, 2, true)], 1)[0]).toMatchObject({ right: 2, ahead: 2 });
    const slope = { climb: 0.6, bank: 0, over: 0 };
    for (let i = 0; i < 60; i++) {
      footing.advance([at(2, 2, false)], (_, ahead) => 0.6 * ahead, slope, 0, FRAME);
    }
    expect(footing.place([at(2, 2, true)], 0)[0]).toMatchObject({ right: 2, ahead: 2 });
  });

  test("is on the bank and not down in a trench", () => {
    for (const heading of [0, 0.7, 3]) {
      const footing = new Footing(1);
      for (let i = 0; i < 60; i++)
        footing.advance([at(2, 1.4, false)], trench, FLAT, heading, FRAME);
      const [foot] = footing.place([at(2, 1.4, true)], heading);
      expect(trench(foot?.right ?? 0, foot?.ahead ?? 2)).toBe(0);
      expect(Math.hypot((foot?.right ?? 9) - 2, (foot?.ahead ?? 9) - 1.4)).toBeLessThan(1);
    }
  });

  test("is there as well while the body is over the trench", () => {
    // All heights are as seen from the floor below its middle.
    const over = (_: number, ahead: number) => (Math.abs(ahead) < 1 ? 0 : 1.8);
    const footing = new Footing(1);
    const lies = { ...FLAT, over: 1.8 };
    for (let i = 0; i < 60; i++) footing.advance([at(2, 2, false)], over, lies, 0, FRAME);
    expect(footing.place([at(2, 2, true)], 0)[0]).toMatchObject({ right: 2, ahead: 2 });
  });

  test("is not on top of sandbags", () => {
    const wall = (_: number, ahead: number) => (Math.abs(ahead - 2) < 0.4 ? 0.9 : 0);
    const footing = new Footing(1);
    for (let i = 0; i < 60; i++) footing.advance([at(2, 2, false)], wall, FLAT, 0, FRAME);
    const [foot] = footing.place([at(2, 2, true)], 0);
    expect(wall(0, foot?.ahead ?? 2)).toBe(0);
  });

  test("stays the same place on the map while the foot is down, whichever way the body turns", () => {
    const footing = new Footing(1);
    for (let i = 0; i < 60; i++) footing.advance([at(0, 2, false)], trench, FLAT, 0, FRAME);
    const [foot] = footing.place([at(0, 2, true)], 0);
    // A quarter to the right, on the spot.
    const turned = Math.PI / 2;
    footing.advance([at(-2, 0, true)], () => -5, FLAT, turned, 1);
    const [later] = footing.place([at(-2, 0, true)], turned);
    expect(later?.right).toBeCloseTo(-(foot?.ahead ?? 0));
    expect(later?.ahead).toBeCloseTo(foot?.right ?? 9);
  });
});
