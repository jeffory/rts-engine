import { describe, expect, test } from "vitest";
import { OpenRooms } from "./open-rooms.ts";

const ROOM = { x: 50, z: 40, heading: 0, halfWidth: 3.5, halfDepth: 2.5 };
const holes = (...rooms: (typeof ROOM)[]) => {
  const open = new OpenRooms();
  open.show(rooms);
  return (x: number, z: number) => open.isIn(x, z);
};

describe("the ground in open rooms", () => {
  test("is left out up to the walls, and nowhere else", () => {
    const isIn = holes(ROOM);
    expect(isIn(50, 40)).toBe(true);
    expect(isIn(53.2, 42.2)).toBe(true);
    // In the logs, and beyond them.
    expect(isIn(53.5, 40)).toBe(false);
    expect(isIn(50, 42.5)).toBe(false);
    expect(isIn(50, 46)).toBe(false);
    expect(holes()(50, 40)).toBe(false);
  });

  test("turns with the structure", () => {
    const isIn = holes({ ...ROOM, heading: Math.PI / 2 });
    expect(isIn(52.2, 43.2)).toBe(true);
    expect(isIn(53.2, 42.2)).toBe(false);
    const slanted = holes({ ...ROOM, heading: Math.PI / 4 });
    // Its right is the south-east then.
    expect(slanted(52.2, 42.2)).toBe(true);
    expect(slanted(52.2, 37.8)).toBe(false);
  });

  test("is there again once the roof is back, and only so many can be open", () => {
    const open = new OpenRooms();
    const many = Array.from({ length: 20 }, (_, i) => ({ ...ROOM, x: 20 * i }));
    open.show(many);
    expect(open.isIn(0, 40)).toBe(true);
    expect(open.uniforms.roomCount.value).toBeLessThan(20);
    open.show([]);
    expect(open.isIn(0, 40)).toBe(false);
    expect(open.uniforms.roomCount.value).toBe(0);
  });
});
