import { beforeEach, describe, expect, test } from "vitest";
import { type BattleEvent, Thrown } from "../sim/snapshot.ts";
import type { SeenGround } from "./seen-ground.ts";
import { highThrow, lowThrow, type Point, ThrownThings } from "./thrown.ts";

/** Out of a low hand beside the door, onto the floor inside. The sill is at z = 0. */
const [FROM, TO] = [
  { x: 0.6, y: 0.95, z: 1.2 },
  { x: -0.2, y: 0, z: -1.6 },
];
const low = Array.from({ length: 180 }, (_, i) => lowThrow(FROM, TO, i / 60));

const steps = (path: readonly Point[]) =>
  path.slice(1).map((at, i) => {
    const last = path[i] ?? at;
    return Math.hypot(at.x - last.x, at.y - last.y, at.z - last.z);
  });

describe("a grenade that goes in through a door", () => {
  test("leaves the hand and comes down where the simulation has it", () => {
    expect(low[0]).toEqual(FROM);
    const lands = low.find(({ y }) => y < 0.09);
    expect(Math.hypot((lands?.x ?? 9) - TO.x, (lands?.z ?? 9) - TO.z)).toBeLessThan(0.15);
  });

  test("flies flat, below the timber over the door and above the sill", () => {
    const at = low.filter(({ z }) => Math.abs(z) < 0.45);
    expect(at.length).toBeGreaterThan(2);
    for (const { y } of at) {
      expect(y).toBeGreaterThan(0.15);
      expect(y).toBeLessThan(1.6);
    }
  });

  test("hops, rolls on, and stays on the floor", () => {
    const end = low.at(-1);
    expect(end?.y).toBe(0);
    expect(low.at(-10)).toEqual(end);
    const beyond = TO.z - (end?.z ?? 0);
    expect(beyond).toBeGreaterThan(0.5);
    expect(beyond).toBeLessThan(1.2);
    for (const { y } of low) expect(y).toBeGreaterThanOrEqual(0);
  });

  test("never jumps from one frame to the next", () => {
    expect(Math.max(...steps(low))).toBeLessThan(0.2);
  });
});

describe("one that is thrown in the open", () => {
  const hand = { x: 0, y: 1.9, z: 0 };
  const trench = { x: 20, y: -1.5, z: 0 };
  const high = Array.from({ length: 160 }, (_, i) => highThrow(hand, trench, i / 60, 1.3, 0));

  test("comes down in time where it goes off, and stays there", () => {
    expect(high[0]).toEqual(hand);
    expect(high[78]).toMatchObject({ x: 20, z: 0 });
    expect(high.at(-1)).toEqual(trench);
    expect(Math.max(...steps(high))).toBeLessThan(0.4);
  });

  test("comes over the edge of a trench, and not through it", () => {
    const edge = high.findIndex(({ x }) => x > 19.4);
    expect(high[edge]?.y).toBeGreaterThan(0);
    for (const { x, y } of high.slice(edge)) if (y < 0) expect(x).toBeCloseTo(20);
  });
});

describe("what is seen of a throw", () => {
  const COMMON = { tick: 1, weapon: 255, entity: 4, x: 0, z: 0, toX: 20, toZ: 0 };
  let things: ThrownThings;
  let popped: Point[];
  let trails: boolean[];
  beforeEach(() => {
    things = new ThrownThings({ cover: () => {} } as unknown as SeenGround);
    [popped, trails] = [[], []];
  });
  /** Goes on for so many seconds, and says when something was seen. */
  const watch = (seconds: number): number[] => {
    const seen: number[] = [];
    for (let i = 1; i <= Math.round(seconds * 60); i++) {
      things.advance(1 / 60, {
        handOf: () => ({ x: 0, y: 2, z: 0 }),
        slitAt: () => undefined,
        trail: (_, smoke) => trails.push(smoke),
        pops: (at) => popped.push(at),
      });
      if (things.shown > 0) seen.push(i / 60);
    }
    return seen;
  };
  const begin = (more: object) => {
    const event = { ...COMMON, type: "throw", seconds: 1.8, bursts: 3.3, ...more };
    things.add(event as BattleEvent & { type: "throw" }, false, { x: 20, y: 0, z: 0 });
  };

  test("a grenade is in the hand first, and lies there until it goes off", () => {
    begin({ what: Thrown.Grenade });
    const seen = watch(5);
    expect(seen[0]).toBeCloseTo(0.6, 1);
    expect(seen.at(-1)).toBeCloseTo(3.3, 1);
    expect([popped, new Set(trails)]).toEqual([[], new Set([false])]);
    expect(trails.length, "all the way").toBeGreaterThan(80);
    expect(things.all).toEqual([]);
  });

  test("one from out of sight is there when it has come down", () => {
    begin({ what: Thrown.Grenade, entity: -1, x: 20 });
    expect(watch(5)[0]).toBeCloseTo(1.8, 1);
    expect(trails).toEqual([]);
  });

  test("smoke comes out of a can once that is down", () => {
    begin({ what: Thrown.Smoke, bursts: 1.8 });
    const seen = watch(1.7);
    expect(popped).toEqual([]);
    expect(watch(2).length).toBeLessThan(10);
    expect(seen[0]).toBeCloseTo(0.6, 1);
    expect(popped).toEqual([{ x: 20, y: 0, z: 0 }]);
    expect(new Set(trails)).toEqual(new Set([true]));
  });
});
