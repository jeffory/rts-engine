import { describe, expect, test } from "vitest";
import { Interpolator } from "./interpolator.ts";
import {
  COLUMNS,
  decodeSnapshot,
  EVENT_WORDS,
  Gun,
  gunIn,
  gunUpIn,
  HEADER_WORDS,
  healthIn,
  isCompanion,
  kindIn,
  ownerIn,
  ownKindIn,
  SNAPSHOT_VERSION,
  suppressionIn,
  weaponIn,
} from "./snapshot.ts";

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

function facing(tick: number, x: number, z: number, turret = [x, z]) {
  const words = new Int32Array(HEADER_WORDS + COLUMNS);
  words.set([SNAPSHOT_VERSION, tick, 1, 0]);
  const packed = ([x = 0, z = 0]: number[]) => ((x * 16384) & 0xffff) | ((z * 16384) << 16);
  words[HEADER_WORDS + 5] = packed([x, z]);
  words[HEADER_WORDS + 7] = packed(turret);
  return decodeSnapshot(words.buffer);
}

/** A snapshot of nobody, with one thing that happened per tick given. */
function happenings(tick: number, events: { tick: number; type: number }[]) {
  const words = new Int32Array(HEADER_WORDS + events.length * EVENT_WORDS);
  words.set([SNAPSHOT_VERSION, tick, 0, 0, events.length]);
  events.forEach(({ tick, type }, i) => {
    words.set([type, tick], HEADER_WORDS + i * EVENT_WORDS);
  });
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

  test("turns a turret apart from the hull", () => {
    const view = new Interpolator();
    view.push(facing(0, 0, -1, [0, -1]));
    view.push(facing(1, 0, -1, [Math.sin(0.4), -Math.cos(0.4)]));
    view.advance(TICK / 2);
    expect(view.frame.heading[0]).toBeCloseTo(0, 3);
    expect(view.frame.aim[0]).toBeCloseTo(0.2, 2);
  });

  test("knows what is done about a gun, and how far that is", () => {
    const all: [Gun, number][] = [
      [Gun.packed, 0],
      [Gun.settingUp, 20],
      [Gun.ready, 63],
      [Gun.packingUp, 40],
    ];
    for (const [stage, done] of all) {
      // Every bit of the word is taken, also the one for the sign.
      const state = 100 | (30 << 8) | (7 << 16) | (done << 24) | (stage << 30) | 0;
      expect(gunIn(state)).toBe(stage);
      expect(gunUpIn(state)).toBeCloseTo(done / 63, 6);
      expect([healthIn(state), suppressionIn(state), weaponIn(state)]).toEqual([100, 30, 7]);
    }
  });

  test("what goes along with a unit is told apart from its people", () => {
    const [person, drone] = [4 | (1 << 16), 4 | (1 << 8) | (1 << 16)];
    expect([person, drone].map(kindIn)).toEqual([4, 4]);
    expect([person, drone].map(ownKindIn)).toEqual([4, 0]);
    expect([person, drone].map(isCompanion)).toEqual([false, true]);
    expect([person, drone].map(ownerIn)).toEqual([1, 1]);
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

  test("whoever goes through a door is on one side or the other", () => {
    const at = (tick: number, x: number, flags: number) => {
      const words = new Int32Array(HEADER_WORDS + COLUMNS);
      words.set([SNAPSHOT_VERSION, tick, 1]);
      words[HEADER_WORDS + 1] = x * 65536;
      words[HEADER_WORDS + 4] = flags << 24;
      return decodeSnapshot(words.buffer);
    };
    const view = new Interpolator();
    view.push(at(0, 10, 16));
    view.push(at(1, 16, 0));
    view.push(at(2, 17, 0));
    view.advance(TICK / 2);
    expect(view.frame.x[0]).toBe(16);
    view.advance(TICK);
    expect(view.frame.x[0]).toBeCloseTo(16.5);
  });

  test("jumps when the simulation was fast-forwarded", () => {
    const view = new Interpolator();
    view.push(snapshot(0, [[1, 0]]));
    view.push(snapshot(500, [[1, 100]]));
    view.advance(TICK);
    expect(view.frame.x[0]).toBe(100);
  });

  test("reads what fell down and which way it faced", () => {
    const words = new Int32Array(HEADER_WORDS + EVENT_WORDS);
    words.set([SNAPSHOT_VERSION, 1, 0, 0, 1]);
    words.set([5, 1, -1, 3 * 65536, 4 * 65536, 65536, 0, 2], HEADER_WORDS);
    const [event] = decodeSnapshot(words.buffer).events;
    expect(event).toMatchObject({ type: "collapse", x: 3, z: 4, kind: 2, heading: Math.PI / 2 });
  });

  test("shows events once, together with the snapshot they belong to", () => {
    const view = new Interpolator();
    const ticks = () => view.takeEvents().map(({ tick }) => tick);
    view.push(happenings(0, []));
    view.push(happenings(1, [{ tick: 1, type: 3 }]));
    view.push(happenings(2, [{ tick: 2, type: 3 }]));
    view.advance(TICK / 2);
    expect(ticks()).toEqual([1]);
    view.advance(TICK / 4);
    expect(ticks()).toEqual([]);
    view.advance(TICK);
    expect(ticks()).toEqual([2]);
  });

  test("after a jump only the last events are shown, and what leaves something behind", () => {
    const view = new Interpolator();
    view.push(happenings(0, []));
    view.push(
      happenings(500, [
        { tick: 100, type: 3 },
        { tick: 100, type: 4 },
        { tick: 101, type: 5 },
        { tick: 499, type: 3 },
      ]),
    );
    view.advance(TICK);
    expect(view.takeEvents().map(({ type }) => type)).toEqual(["death", "collapse", "blast"]);
  });

  test("tells how much of the battle went by, jumps included", () => {
    const view = new Interpolator();
    view.push(snapshot(0, [[1, 0]]));
    view.push(snapshot(1, [[1, 1]]));
    expect(view.advance(TICK / 2)).toBeCloseTo(TICK / 2);
    expect(view.advance(TICK * 3)).toBeCloseTo(TICK / 2);
    expect(view.advance(TICK)).toBe(0);
    view.push(snapshot(201, [[1, 2]]));
    expect(view.advance(TICK)).toBeCloseTo(200 * TICK);
  });

  test("runs as slowly as the battle does", () => {
    const view = new Interpolator();
    view.speed = 0.5;
    view.push(snapshot(0, [[1, 0]]));
    view.push(snapshot(1, [[1, 10]]));
    expect(view.advance(TICK)).toBeCloseTo(TICK / 2);
    expect(view.frame.x[0]).toBeCloseTo(5);
    view.advance(TICK / 2);
    expect(view.frame.x[0]).toBeCloseTo(7.5);
  });

  test("another snapshot of the same tick takes the place of the last one", () => {
    const view = new Interpolator();
    const [first, last, better] = [snapshot(0, [[1, 0]]), snapshot(1, [[1, 10]]), snapshot(1, [])];
    view.push(first);
    view.push(last);
    view.advance(TICK / 2);
    expect(view.push(better)).toEqual([last.buffer]);
    expect(view.newest).toBe(better);
    view.advance(TICK);
    expect(view.settled).toBe(true);
    expect(view.frame.count).toBe(0);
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
