import { describe, expect, test } from "vitest";
import { type Digger, type Dug, diggersAmong, Openings } from "./openings.ts";

const FRAME = 1 / 60;
const site = (more: Partial<Dug> = {}): Dug => ({
  id: 3,
  owner: 1,
  x: 50,
  z: 50,
  health: 0,
  ...more,
});
const digger = (more: Partial<Digger> = {}): Digger => ({ owner: 1, x: 50, z: 45.5, ...more });

/** It grows by so many percent each second for a while. */
function grow(all: Openings, from: number, to: number, diggers: readonly Digger[] = []): number {
  let clods = 0;
  for (let health = from; health < to; health += 8 * FRAME) {
    all.advance([site({ health: Math.floor(health) })], diggers, FRAME);
    clods += all.heaves.reduce((sum, heave) => sum + heave.clods, 0);
  }
  return clods;
}

test("only those dig from above who are at work there, and not below the ground", () => {
  const [working, below] = [1 << 24, 16 << 24];
  const packed = [1 | working, 1 | working | below, 1, 0 | working, 1 | working | (1 << 16)];
  const frame = {
    count: packed.length,
    packed: Int32Array.from(packed),
    x: Float32Array.from(packed, (_, i) => i),
    z: Float32Array.from(packed, () => 7),
  };
  expect(diggersAmong(frame, [{}, { digs_tunnels: true }])).toEqual([
    { owner: 0, x: 0, z: 7 },
    { owner: 1, x: 4, z: 7 },
  ]);
});

describe("a mouth of a tunnel that is being dug", () => {
  test("is opened from below if nobody works at it, and throws up more and more", () => {
    const all = new Openings();
    const parts = [
      [0, 10],
      [10, 20],
      [20, 30],
      [30, 40],
    ].map(([from = 0, to = 0]) => grow(all, from, to));
    expect([...all.below]).toEqual([3]);
    parts.slice(1).forEach((much, i) => {
      expect(much).toBeGreaterThan(1.15 * (parts[i] ?? 0));
    });
  });

  test("is dug from above as long as somebody works at it", () => {
    const all = new Openings();
    expect(grow(all, 0, 40, [digger()])).toBe(0);
    expect(all.below.size).toBe(0);
    // Whoever works for others, or far away, has nothing to do with it.
    const others = new Openings();
    expect(grow(others, 0, 40, [digger({ owner: 0 }), digger({ z: 20 })])).toBeGreaterThan(5);
    expect(others.below.has(3)).toBe(true);
  });

  test("is quiet when nobody goes on with it, but stays as it is", () => {
    const all = new Openings();
    grow(all, 0, 30);
    let clods = 0;
    for (let t = 0; t < 5; t += FRAME) {
      all.advance([site({ health: 30 })], [], FRAME);
      if (t > 2) clods += all.heaves.reduce((sum, heave) => sum + heave.clods, 0);
    }
    expect(clods).toBe(0);
    expect(all.below.has(3)).toBe(true);
  });

  test("tells nothing about one that has only come into sight", () => {
    const all = new Openings();
    all.advance([site({ health: 40 })], [], FRAME);
    expect(all.below.size).toBe(0);
    expect(all.heaves).toEqual([]);
  });

  test("shakes the ground, and bursts once", () => {
    const all = new Openings();
    let [shakes, bursts] = [0, 0];
    for (let health = 0; health < 100; health += 8 * FRAME) {
      all.advance([site({ health: Math.floor(health) })], [], FRAME);
      for (const heave of all.heaves) {
        if (heave.shakes > 0) shakes++;
        if (heave.bursts) bursts++;
      }
    }
    expect(bursts).toBe(1);
    expect(shakes).toBeGreaterThan(6);
    expect(shakes).toBeLessThan(30);
  });

  test("is forgotten once it is finished or gone", () => {
    const all = new Openings();
    grow(all, 0, 20);
    all.advance([], [], FRAME);
    expect(all.below.size).toBe(0);
    expect(all.heaves).toEqual([]);
  });
});
