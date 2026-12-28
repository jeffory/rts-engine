import { describe, expect, test } from "vitest";
import type { StructureKind } from "../sim/module.ts";
import { hash } from "../terrain/noise.ts";
import { dustFrom, type Hole, holesOf } from "./opening-dust.ts";

const HOUSE: StructureKind = {
  name: "house",
  about: "",
  may_build: true,
  only_in_matches: false,
  build_s: 20,
  width_cm: 800,
  depth_cm: 600,
  height_cm: 210,
  port_height_cm: 120,
  port_arc_deg: 90,
  ports: [
    [100, 375, 0, 1],
    [-475, 0, -1, 0],
  ],
  door: [500, 120, 1, 0],
};
/** It looks north. */
const NORTH = { x: 50, z: 40, heading: 0, floor: 3 };

const luck = () => {
  let n = 0;
  return () => hash(n++, 5);
};
const dust = (hole: Hole, strength = 1) => dustFrom([hole], strength, luck());

describe("holesOf", () => {
  const [front, left, door] = holesOf(HOUSE, NORTH) as [Hole, Hole, Hole];

  test("finds nothing in a structure without any", () => {
    expect(holesOf({ ...HOUSE, ports: [], door: null }, NORTH)).toEqual([]);
  });

  test("finds each port and the door in the outside of the walls", () => {
    expect(front.x).toBeCloseTo(51);
    expect(front.z).toBeGreaterThan(40 - 3.75);
    expect(front.z).toBeLessThan(40 - 3);
    expect(front.out).toEqual({ x: 0, z: -1 });
    expect(left.x).toBeLessThan(50 - 4);
    expect(left.out.x).toBeCloseTo(-1);
    expect([front.door, left.door, door.door]).toEqual([false, false, true]);
    expect(door.z).toBeCloseTo(40 - 1.2);
    expect(door.x).toBeGreaterThan(54);
  });

  test("turns with the structure", () => {
    const [turned] = holesOf(HOUSE, { ...NORTH, heading: Math.PI / 2 }) as [Hole];
    expect(turned.out.x).toBeCloseTo(1);
    expect(turned.x).toBeGreaterThan(53);
    expect(turned.z).toBeCloseTo(41);
  });
});

describe("dustFrom", () => {
  const holes = holesOf(HOUSE, NORTH) as [Hole, Hole, Hole];
  const [slit, , door] = holes;

  test("comes out of every hole, away from the wall", () => {
    for (const hole of holes) {
      const puffs = dust(hole);
      expect(puffs.length).toBeGreaterThan(0);
      for (const { at, speed } of puffs) {
        expect((at[0] - hole.x) * hole.out.x + (at[2] - hole.z) * hole.out.z).toBeGreaterThan(-0.3);
        expect(speed[0] * hole.out.x + speed[2] * hole.out.z).toBeGreaterThanOrEqual(0);
      }
    }
  });

  test("never comes through the roof", () => {
    for (const { at } of dustFrom(holes, 2, luck())) {
      expect(at[1]).toBeLessThan(NORTH.floor + HOUSE.height_cm / 100);
      expect(at[1]).toBeGreaterThan(NORTH.floor);
    }
  });

  test("most of it comes through the door", () => {
    expect(dust(door).length).toBeGreaterThan(dust(slit).length);
  });

  test("is more when it is stronger, and hangs about for longer", () => {
    const longest = (strength: number) =>
      Math.max(...dust(door, strength).map(({ seconds, delay = 0 }) => seconds + delay));
    expect(dust(slit, 1.7).length).toBeGreaterThan(dust(slit, 1).length);
    expect(dust(slit, 0.5).length).toBeLessThan(dust(slit, 1).length);
    expect(longest(1.7)).toBeGreaterThan(longest(0.5));
  });
});
