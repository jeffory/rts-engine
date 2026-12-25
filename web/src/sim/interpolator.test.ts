import { describe, expect, test } from "vitest";
import { Interpolator } from "./interpolator.ts";
import { COLUMNS, decodeSnapshot, HEADER_WORDS, SNAPSHOT_VERSION } from "./snapshot.ts";

/** entities: [id, x metres] */
function snapshot(tick: number, entities: [number, number][]) {
  const n = entities.length;
  const words = new Int32Array(HEADER_WORDS + n * COLUMNS);
  words.set([SNAPSHOT_VERSION, tick, n, 0]);
  entities.forEach(([id, x], i) => {
    words[HEADER_WORDS + i] = id;
    words[HEADER_WORDS + n + i] = x * 65536;
  });
  return decodeSnapshot(words.buffer);
}

function facing(tick: number, x: number, z: number) {
  const words = new Int32Array(HEADER_WORDS + COLUMNS);
  words.set([SNAPSHOT_VERSION, tick, 1, 0]);
  words[HEADER_WORDS + 5] = ((x * 16384) & 0xffff) | ((z * 16384) << 16);
  return decodeSnapshot(words.buffer);
}

const TICK = 1 / 20;

describe("Interpolator", () => {
  test("turns the short way round, through north", () => {
    const view = new Interpolator();
    const [sin, cos] = [Math.sin(0.4), Math.cos(0.4)];
    view.push(facing(0, -sin, -cos));
    view.push(facing(1, sin, -cos));
    view.advance(0);
    expect(view.frame.heading[0]).toBeCloseTo(-0.4, 2);
    view.advance(TICK / 2);
    expect(view.frame.heading[0]).toBeCloseTo(0, 2);
    view.advance(TICK / 2);
    expect(view.frame.heading[0]).toBeCloseTo(0.4, 2);
  });

  test("moves smoothly between ticks, one tick behind the newest", () => {
    const view = new Interpolator();
    view.push(snapshot(0, [[7, 0]]));
    view.push(snapshot(1, [[7, 10]]));
    view.advance(TICK / 2);
    expect(view.frame.x[0]).toBeCloseTo(5);
    view.advance(TICK / 4);
    expect(view.frame.x[0]).toBeCloseTo(7.5);
  });

  test("stops at the newest snapshot when no more arrive", () => {
    const view = new Interpolator();
    view.push(snapshot(0, [[7, 0]]));
    view.push(snapshot(1, [[7, 10]]));
    view.advance(TICK * 9);
    expect(view.frame.x[0]).toBe(10);
  });

  test("matches entities by id when others appear or die", () => {
    const view = new Interpolator();
    view.push(
      snapshot(0, [
        [1, 0],
        [2, 20],
        [5, 50],
      ]),
    );
    view.push(
      snapshot(1, [
        [2, 30],
        [5, 60],
        [9, 90],
      ]),
    );
    view.advance(TICK / 2);
    expect(view.frame.count).toBe(3);
    expect([...view.frame.ids.subarray(0, 3)]).toEqual([2, 5, 9]);
    expect(view.frame.x[0]).toBeCloseTo(25);
    expect(view.frame.x[1]).toBeCloseTo(55);
    expect(view.frame.x[2]).toBe(90);
  });

  test("jumps when the simulation was fast-forwarded", () => {
    const view = new Interpolator();
    view.push(snapshot(0, [[1, 0]]));
    view.push(snapshot(500, [[1, 100]]));
    view.advance(TICK);
    expect(view.frame.x[0]).toBe(100);
  });

  test("hands back buffers it no longer needs so they can be reused", () => {
    const view = new Interpolator();
    const retired: ArrayBuffer[] = [];
    for (let tick = 0; tick < 50; tick++) {
      retired.push(...view.push(snapshot(tick, [[1, tick]])));
      view.advance(TICK);
    }
    expect(retired.length).toBeGreaterThan(44);
  });
});
