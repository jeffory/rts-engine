import { describe, expect, test } from "vitest";
import type { Actor, Situation, Standing } from "./figures.ts";
import { Settler, siteFor } from "./settler.ts";

const FRAME = 1 / 60;
const flat = { heightAt: () => 0, dugAt: () => 0, wallNear: () => undefined };

/** Writes down what it is told. */
class Player implements Actor<string> {
  doing = "walk";
  readonly went: { x: number; z: number }[] = [];
  readonly headings: number[] = [];
  fire(): void {}
  advance(_moved: number, { went, heading }: Situation): void {
    if (went) this.went.push(went);
    this.headings.push(heading);
  }
  pose(): string {
    return "walks";
  }
  sit(): (age: number) => string {
    return (age) => `sits ${age.toFixed(1)}`;
  }
  die(): (age: number) => string {
    return () => "dead";
  }
}

const EDGE: Standing = { x: 100, z: 55, above: 0, heading: 0 };
const SITE = { id: 7, owner: 0, x: 100, z: 50, health: 1 };
function until(settler: Settler<string>, done: () => boolean, most = 60): number {
  let seconds = 0;
  while (!done() && seconds < most) {
    settler.advance(flat as never, FRAME);
    seconds += FRAME;
  }
  return seconds;
}

describe("whoever turns into a building", () => {
  test("goes to the middle of it first, and sits down there", () => {
    const player = new Player();
    const settler = new Settler(player, EDGE, SITE);
    expect(settler.pose()).toBe("walks");
    const took = until(settler, () => settler.pose().startsWith("sits"));
    expect(took).toBeLessThan(3);
    const { x, z } = settler.standing;
    expect(Math.hypot(x - SITE.x, z - SITE.z)).toBeLessThan(0.3);
    // It is told exactly how far it is moved, or else its feet slide.
    expect(player.went.reduce((sum, w) => sum + w.z, EDGE.z)).toBeCloseTo(z, 5);
    for (const w of player.went) expect(Math.hypot(w.x, w.z) / FRAME).toBeLessThan(3.4);
  });

  test("turns there like something heavy, and not at once", () => {
    const player = new Player();
    const settler = new Settler(player, { ...EDGE, heading: 2.5 }, SITE);
    until(settler, () => settler.pose().startsWith("sits"));
    const all = [2.5, ...player.headings];
    all.slice(1).forEach((heading, i) => {
      expect(Math.abs(heading - (all[i] ?? 0))).toBeLessThan(0.09);
    });
    const { x, z } = settler.standing;
    expect(Math.hypot(x - SITE.x, z - SITE.z)).toBeLessThan(0.3);
  });

  test("sinks into what grows, and is gone before that is finished", () => {
    const settler = new Settler(new Player(), EDGE, SITE);
    until(settler, () => settler.pose().startsWith("sits"));
    until(settler, () => false, 2);
    expect(settler.standing.above).toBe(0);
    const seconds = until(settler, () => settler.over);
    expect(settler.standing.above).toBeLessThan(-2.5);
    expect(seconds).toBeGreaterThan(5);
    expect(seconds).toBeLessThan(17);
  });

  test("has given way when the first pods come up, about nine seconds after the beginning", () => {
    const settler = new Settler(new Player(), EDGE, SITE);
    until(settler, () => false, 6);
    expect(settler.standing.above).toBeGreaterThan(-0.7);
    until(settler, () => false, 3.5);
    expect(settler.standing.above).toBeLessThan(-1.8);
  });

  test("goes at once if the building is beaten down again", () => {
    const settler = new Settler(new Player(), EDGE, SITE);
    until(settler, () => false, 4);
    settler.leave();
    expect(until(settler, () => settler.over)).toBeLessThan(2.1);
  });
});

describe("the place of a new building", () => {
  const sites = [SITE, { ...SITE, id: 8, x: 130 }, { ...SITE, id: 9, owner: 1, z: 56 }];
  const near = (x: number, z: number, taken: number[] = []) =>
    siteFor(sites, 0, x, z, new Set(taken))?.id;

  test("belongs to whoever stood beside it and is of the same side", () => {
    expect(near(100, 56)).toBe(7);
    expect(near(131, 44)).toBe(8);
    expect(near(115, 75)).toBeUndefined();
  });

  test("is known at once, while nothing of it is there", () => {
    expect(siteFor([{ ...SITE, health: 0 }], 0, 100, 56, new Set())?.id).toBe(7);
  });

  test("is not one that was there before", () => {
    expect(siteFor([{ ...SITE, health: 60 }], 0, 100, 56, new Set())).toBeUndefined();
  });

  test("belongs to one only", () => {
    expect(near(100, 56, [7])).toBeUndefined();
  });
});
