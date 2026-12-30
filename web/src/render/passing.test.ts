import { describe, expect, test } from "vitest";
import type { StructureKind } from "../sim/module.ts";
import type { Actor, Situation } from "./figures.ts";
import { aheadOf, Climber, Diver, type Mouth, mouthNear, mouthsAmong, PIT } from "./passing.ts";

const FRAME = 1 / 60;
const flat = { heightAt: () => 2, dugAt: () => 0, wallNear: () => undefined } as never;
const KINDS = [
  { name: "wall", tunnel: false, door: null },
  { name: "tunnel_mouth", tunnel: true, door: [0, 350, 0, 1] },
] as unknown as StructureKind[];
/** It faces the positive x. */
const PLACE = { x: 40, z: 50, heading: Math.PI / 2, owner: 1, finished: true, health: 100, id: 5 };
const [MOUTH] = mouthsAmong([{ ...PLACE, kind: 1 }], KINDS) as [Mouth];

class Player implements Actor<string> {
  doing = "walk";
  readonly seen: Situation[] = [];
  readonly moved: number[] = [];
  fire(): void {}
  advance(moved: number, around: Situation): void {
    this.moved.push(moved);
    this.seen.push(around);
  }
  pose(): string {
    return "walks";
  }
  die(): (age: number) => string {
    return () => "dead";
  }
}

describe("the mouths of tunnels", () => {
  test("are all buildings with a tunnel, once they are finished", () => {
    const of = (more: object) => mouthsAmong([{ ...PLACE, kind: 1, ...more }], KINDS).length;
    expect(of({})).toBe(1);
    expect(of({ kind: 0 })).toBe(0);
    expect(of({ finished: false, health: 40 })).toBe(0);
    // Whoever has opened it comes out in the same moment.
    expect(of({ finished: false, health: 99 })).toBe(1);
  });

  test("have their doorstep in front of them", () => {
    expect(MOUTH.door.x).toBeCloseTo(43.5);
    expect(MOUTH.door.z).toBeCloseTo(50);
    expect(aheadOf(MOUTH, 43, 50).front).toBeCloseTo(3);
    expect(aheadOf(MOUTH, 43, 51).right).toBeCloseTo(1);
  });

  test("are found by those of their own side who stand at the doorstep", () => {
    expect(mouthNear([MOUTH], 1, 44, 51, 3)).toBe(MOUTH);
    expect(mouthNear([MOUTH], 0, 44, 51, 3)).toBeUndefined();
    expect(mouthNear([MOUTH], 1, 48, 51, 3)).toBeUndefined();
    const other = { ...MOUTH, id: 6, door: { x: 45, z: 51 } };
    expect(mouthNear([MOUTH, other], 1, 44.5, 51, 3)).toBe(other);
  });
});

describe.each([
  ["small", 1.3, 7.8],
  ["large", 3.6, 3.3],
])("somebody %s who goes into a tunnel", (_, tall, pace) => {
  const dive = (x: number, z: number, heading: number) => {
    const player = new Player();
    const diver = new Diver(player, { x, z, heading, above: 0 }, MOUTH, tall, pace);
    const way = [diver.standing];
    for (let t = 0; t < 10 && !diver.over; t += FRAME) {
      diver.advance(flat, FRAME);
      way.push(diver.standing);
    }
    return { player, diver, way };
  };

  test("runs there from where it was, and is gone soon", () => {
    for (const [x, z, heading] of [
      [44, 50, -Math.PI / 2],
      [44.5, 52.5, -1.2],
      [43, 47.5, 2],
    ] as const) {
      const { way, diver } = dive(x, z, heading);
      expect(diver.over).toBe(true);
      expect(way.length * FRAME).toBeLessThan(2.6);
      expect(way[0]).toMatchObject({ x, z, above: 0 });
      way.slice(1).forEach((at, i) => {
        const before = way[i];
        if (!before) return;
        const by = Math.hypot(at.x - before.x, at.z - before.z);
        expect(by).toBeLessThan((Math.max(pace, 5) + 0.1) * FRAME);
        expect(Math.abs(at.above - before.above)).toBeLessThan(0.25);
        expect(at.above).toBeLessThanOrEqual(before.above);
      });
    }
  });

  test("only sinks where the pit is, between the ribs, until nothing is left of it", () => {
    const { way } = dive(44.5, 52.5, -1.2);
    for (const { x, z, above } of way) {
      const { front, right } = aheadOf(MOUTH, x, z);
      if (front > PIT.begins) expect(above).toBe(0);
      else expect(Math.abs(right)).toBeLessThan(1.5);
    }
    expect(way.at(-1)?.above).toBeLessThan(-tall);
  });

  test("is told how far it is moved, and that it goes down", () => {
    const { player, way } = dive(44, 50, -Math.PI / 2);
    const x = player.seen.reduce((sum, { went }) => sum + (went?.x ?? 0), 44);
    expect(x).toBeCloseTo(way.at(-1)?.x ?? 0, 5);
    const steep = player.seen.map(({ ground }) => ground(0, 1) - ground(0, -1));
    expect(steep[0]).toBeCloseTo(0);
    expect(Math.min(...steep)).toBeLessThan(-0.7);
    expect(Math.min(...steep)).toBeGreaterThan(-2);
  });
});

describe.each([
  ["small", 1.3, 7.8],
  ["large", 3.6, 3.3],
])("somebody %s who comes out of a tunnel", (_, tall, pace) => {
  test("climbs out of the pit, and catches up with where it is", () => {
    const climber = new Climber(MOUTH, tall);
    let [x, z, before] = [
      MOUTH.door.x,
      MOUTH.door.z,
      undefined as { x: number; z: number; deep: number } | undefined,
    ];
    const first = climber.place(x, z, 0);
    expect(first.deep).toBeGreaterThan(tall);
    expect(aheadOf(MOUTH, first.x, first.z).front).toBeLessThan(PIT.ends + 0.05);
    let t = 0;
    for (; t < 6 && !climber.over; t += FRAME) {
      // It goes on, and to one side.
      const left = Math.max(0, 1 - t / (6 / pace));
      x += left > 0 ? 0.9 * pace * FRAME : 0;
      z += left > 0 ? 0.4 * pace * FRAME : 0;
      const at = climber.place(x, z, FRAME);
      const { front, right } = aheadOf(MOUTH, at.x, at.z);
      if (front < PIT.begins) expect(Math.abs(right)).toBeLessThan(1.8);
      else expect(at.deep).toBe(0);
      if (before) {
        const by = Math.hypot(at.x - before.x, at.z - before.z);
        expect(by).toBeLessThan((1.1 * pace + 2.7) * FRAME);
        expect(at.deep).toBeLessThanOrEqual(before.deep);
      }
      before = at;
    }
    expect(t).toBeLessThan(2.6);
    expect(t).toBeGreaterThan(0.5);
    const at = climber.place(x, z, FRAME);
    expect(at).toEqual({ x, z, deep: 0 });
  });

  test("goes up a slope", () => {
    const climber = new Climber(MOUTH, tall);
    const { x, z } = climber.place(MOUTH.door.x, MOUTH.door.z, 0.3);
    const ground = climber.slope(x, z, Math.PI / 2, () => 0);
    expect(ground(0, 1) - ground(0, -1)).toBeGreaterThan(0.7);
  });
});
