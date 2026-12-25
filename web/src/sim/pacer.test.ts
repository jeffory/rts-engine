import { describe, expect, test } from "vitest";
import { Pacer } from "./pacer.ts";

/** Total ticks over `ms`, polled at an awkward interval. */
function ticksOver(pacer: Pacer, ms: number, poll = 7): number {
  let total = 0;
  for (let now = 0; now <= ms; now += poll) total += pacer.due(now);
  return total;
}

describe("Pacer", () => {
  test("runs 20 ticks per second whatever the timer does", () => {
    for (const poll of [3, 7, 16, 49]) {
      const total = ticksOver(new Pacer(), 10_000, poll);
      expect(Math.abs(total - 200)).toBeLessThanOrEqual(1);
    }
  });

  test("scales with speed", () => {
    const pacer = new Pacer();
    pacer.speed = 4;
    expect(Math.abs(ticksOver(pacer, 10_000) - 800)).toBeLessThanOrEqual(1);
  });

  test("produces nothing while paused and does not catch up afterwards", () => {
    const pacer = new Pacer();
    pacer.due(0);
    pacer.paused = true;
    expect(pacer.due(5_000)).toBe(0);
    pacer.paused = false;
    expect(pacer.due(5_010)).toBe(0);
    expect(pacer.due(5_060)).toBe(1);
  });

  test("drops time instead of spiralling after a long stall", () => {
    const pacer = new Pacer();
    pacer.due(0);
    expect(pacer.due(60_000)).toBeLessThanOrEqual(5);
    expect(pacer.due(60_001)).toBe(0);
  });
});
