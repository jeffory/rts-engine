import { describe, expect, test } from "vitest";
import { whereIs } from "./grenades.ts";

/** Out of a low hand beside the door, onto the floor inside. The sill is at z = 0. */
const [FROM, TO] = [
  { x: 0.6, y: 0.95, z: 1.2 },
  { x: -0.2, y: 0, z: -1.6 },
];
const path = Array.from({ length: 180 }, (_, i) => whereIs(FROM, TO, i / 60));

describe("a grenade that goes in through a door", () => {
  test("leaves the hand and comes down where the simulation has it", () => {
    expect(path[0]).toEqual(FROM);
    const lands = path.find(({ y }) => y < 0.09);
    expect(Math.hypot((lands?.x ?? 9) - TO.x, (lands?.z ?? 9) - TO.z)).toBeLessThan(0.15);
  });

  test("flies flat, below the timber over the door and above the sill", () => {
    const at = path.filter(({ z }) => Math.abs(z) < 0.45);
    expect(at.length).toBeGreaterThan(2);
    for (const { y } of at) {
      expect(y).toBeGreaterThan(0.15);
      expect(y).toBeLessThan(1.6);
    }
  });

  test("hops, rolls on, and stays on the floor", () => {
    const end = path.at(-1);
    expect(end?.y).toBe(0);
    expect(path.at(-10)).toEqual(end);
    const beyond = TO.z - (end?.z ?? 0);
    expect(beyond).toBeGreaterThan(0.5);
    expect(beyond).toBeLessThan(1.2);
    for (const { y } of path) expect(y).toBeGreaterThanOrEqual(0);
  });

  test("never jumps from one frame to the next", () => {
    path.slice(1).forEach((at, i) => {
      const last = path[i] ?? at;
      expect(Math.hypot(at.x - last.x, at.y - last.y, at.z - last.z)).toBeLessThan(0.2);
    });
  });
});
