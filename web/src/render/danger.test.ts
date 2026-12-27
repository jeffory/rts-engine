import { beforeEach, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import { type BattleEvent, Thrown } from "../sim/snapshot.ts";
import { TerrainField } from "../terrain/field.ts";
import { DangerMarks } from "./danger.ts";
import type { Flying } from "./thrown.ts";

const [US, THEM] = [0, 1];
const BLAST_M = 3;

let marks: DangerMarks;
beforeEach(() => {
  const ground = new TerrainField();
  const cells = 64 * 64;
  Object.assign(ground, {
    size: 64,
    height: new Int16Array(cells),
    surface: new Uint8Array(cells),
  });
  marks = new DangerMarks(ground, US);
});

/** People, each with an owner and a place. */
const frame = (...people: readonly [owner: number, x: number, z: number][]) =>
  ({
    count: people.length,
    packed: Int32Array.from(people, ([owner]) => owner << 16),
    x: Float32Array.from(people, ([, x]) => x),
    z: Float32Array.from(people, ([, , z]) => z),
  }) as unknown as Frame;

/** One that comes down at 30, 30 after 1.5 seconds and goes off after 3. */
const flying = (more: Partial<Flying> = {}, event = {}): Flying => ({
  event: {
    ...{ type: "throw", tick: 1, entity: 9, x: 30, z: 12, weapon: 4 },
    ...{ what: Thrown.Grenade, toX: 30, toZ: 30, seconds: 1.5, bursts: 3, ...event },
  } as BattleEvent & { type: "throw" },
  ...{ own: false, to: { x: 30, y: 0, z: 30 }, rim: 0, ago: 1 },
  ...{ from: undefined, trail: undefined, ...more },
});

const shown = (one: Flying, now: Frame) => {
  marks.update([one], now, () => BLAST_M);
  return marks.shown;
};

test("only one that comes down beside the player's own people is marked", () => {
  expect(shown(flying(), frame([US, 32, 31]))).toMatchObject([{ x: 30, z: 30, radius: BLAST_M }]);
  expect(shown(flying(), frame([US, 36, 30], [THEM, 30, 30]))).toEqual([]);
  // Those who threw it know.
  expect(shown(flying({ own: true }), frame([US, 32, 31]))).toEqual([]);
  // Those are inside, and it does not reach anybody out here.
  expect(shown(flying({}, { what: Thrown.Inside }), frame([US, 32, 31]))).toEqual([]);
});

test("it is marked from the moment it leaves the hand, and closes in until it goes off", () => {
  const near = frame([US, 30, 30]);
  expect(shown(flying({ ago: 0.1 }), near)).toEqual([]);
  const left = [0.8, 1.5, 2.9].map((ago) => shown(flying({ ago }), near)[0]?.left ?? 9);
  expect(left[0]).toBeLessThan(1);
  expect(left[0]).toBeGreaterThan(left[1] ?? 9);
  expect(left[1]).toBeGreaterThan(left[2] ?? 9);
  expect(left[2]).toBeCloseTo(0, 1);
});

test("one that nobody has seen being thrown is marked once it lies there", () => {
  const near = frame([US, 30, 30]);
  const unseen = (ago: number) => flying({ ago }, { entity: -1 });
  expect(shown(unseen(1.4), near)).toEqual([]);
  expect(shown(unseen(1.6), near)).toHaveLength(1);
});

test("it stays marked when they have run away from it", () => {
  const one = flying();
  expect(shown(one, frame([US, 30, 30]))).toHaveLength(1);
  expect(shown(one, frame([US, 45, 30]))).toHaveLength(1);
  marks.update([], frame([US, 45, 30]), () => BLAST_M);
  expect(marks.shown).toEqual([]);
});
