import { beforeEach, describe, expect, test } from "vitest";
import type { Frame } from "./sim/interpolator.ts";
import type { UnitKind } from "./sim/module.ts";
import type { Cloud } from "./sim/smoke.ts";
import { Throws } from "./throws.ts";

const [THROWERS, MORTAR] = [0, 1];
const SQUAD = 7;
const KINDS = [
  { weapons: [[0, 4]], smoke: { fired: false, flight_ms: 1800 } },
  { weapons: [[2, 1]], smoke: { fired: true, flight_ms: 3000 } },
] as unknown as UnitKind[];

/** People of one unit: where they are, what they hold and whether they only come along. */
function frame(kind: number, people: { x: number; weapon?: number; along?: boolean }[]): Frame {
  const n = people.length;
  return {
    count: n,
    ids: Int32Array.from({ length: n }, (_, i) => 100 + i),
    unitIds: new Int32Array(n).fill(SQUAD),
    packed: Int32Array.from(people, ({ along }) => kind | (along ? 1 << 8 : 0)),
    state: Int32Array.from(people, ({ weapon = 0 }) => weapon << 16),
    x: Float32Array.from(people, ({ x }) => x),
    z: new Float32Array(n),
    heading: new Float32Array(n),
    aim: new Float32Array(n),
    learned: new Map(),
  };
}
const cloud = (x: number, lands: number): Cloud => ({
  ...{ x, z: 0, wide: 4.5, radius: 0, own: true, left: 400, by: SQUAD },
  lands,
});

let seen: unknown[][];
let throws: Throws;
let tick: number;
beforeEach(() => {
  seen = [];
  tick = 100;
  throws = new Throws({
    swing: (entity, bearing) => seen.push(["swing", entity, Math.round(bearing * 100) / 100]),
    hurl: (entity, _, to, seconds) => seen.push(["hurl", entity, to.x, Math.round(10 * seconds)]),
    pop: ({ x }, wide) => seen.push(["pop", x, wide]),
  });
});

/** Goes on for so many ticks as the page does it: told once for each, drawn three times. */
function play(ticks: number, of: Frame, clouds: (tick: number) => Cloud[]) {
  const fired = [];
  for (let i = 0; i < ticks; i++) {
    throws.told(clouds(tick), tick);
    tick++;
    for (let k = 0; k < 3; k++) fired.push(...throws.advance(of, KINDS, 1 / 60));
  }
  return fired;
}
/** They land at these ticks, and are told from the beginning. */
const landing = (all: [x: number, at: number][]) => (now: number) =>
  all.map(([x, at]) => cloud(x, Math.max(0, at - now)));
const what = () => seen.map(([what]) => what);

describe("smoke thrown by hand", () => {
  test("is thrown by whoever is nearest, and lands when the simulation says so", () => {
    const people = [{ x: 0 }, { x: 5 }, { x: 9, along: true }];
    play(20, frame(THROWERS, people), landing([[30, 150]]));
    expect(seen, "a flight takes 1.8 seconds").toEqual([["swing", 101, 1.57]]);
    play(10, frame(THROWERS, people), landing([[30, 150]]));
    expect(seen[1], "0.6 seconds later").toEqual(["hurl", 101, 30, 12]);
    play(30, frame(THROWERS, people), landing([[30, 150]]));
    expect(seen.slice(2)).toEqual([["pop", 30, 4.5]]);
  });

  test("two at a time are thrown by two of them", () => {
    const both = landing([
      [30, 150],
      [36, 158],
    ]);
    play(70, frame(THROWERS, [{ x: 0 }, { x: 5 }]), both);
    expect(seen.filter(([what]) => what === "swing").map(([, who]) => who)).toEqual([101, 100]);
    expect(what().filter((it) => it === "pop")).toHaveLength(2);
  });

  test("stays in the hand of whoever is gone before they have thrown it", () => {
    play(10, frame(THROWERS, [{ x: 0 }]), landing([[30, 150]]));
    play(60, frame(THROWERS, []), () => []);
    expect(seen).toEqual([]);
  });

  test("lands even if they fall after that", () => {
    play(30, frame(THROWERS, [{ x: 0 }]), landing([[30, 150]]));
    play(40, frame(THROWERS, []), landing([[30, 150]]));
    expect(what()).toEqual(["swing", "hurl", "pop"]);
  });
});

test("a mortar fires its smoke as it does its shells", () => {
  const crew = frame(MORTAR, [
    { x: 0, weapon: 1 },
    { x: 3, weapon: 2 },
  ]);
  const fired = play(70, crew, landing([[60, 165]]));
  expect(fired).toEqual([
    expect.objectContaining({ type: "launch", weapon: 2, entity: 101, x: 3, toX: 60 }),
  ]);
  expect(fired[0]).toHaveProperty("seconds", expect.closeTo(3, 1));
  expect(seen).toEqual([["pop", 60, 4.5]]);
});

test("nothing is caught up on after time has jumped", () => {
  const people = frame(THROWERS, [{ x: 0 }]);
  play(5, people, landing([[30, 200]]));
  tick = 400;
  play(5, people, landing([[30, 200]]));
  expect(seen).toEqual([]);
});

test("smoke of others comes out of nowhere", () => {
  const theirs = { ...cloud(30, 0), own: false, by: undefined };
  play(20, frame(THROWERS, [{ x: 0 }]), () => [theirs]);
  expect(seen).toEqual([]);
});
