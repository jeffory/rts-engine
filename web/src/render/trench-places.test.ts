import { beforeAll, describe, expect, test } from "vitest";
import type { TerrainField } from "../terrain/field.ts";
import { Surface } from "../terrain/field.ts";
import { buildChunk } from "../terrain/mesher.ts";
import { explode, simulate } from "../terrain/testing.ts";
import { LEDGE_DEEP_M, LEDGE_M } from "../terrain/timber.ts";
import { Ledges } from "./ledges.ts";
import { type Place, TrenchPlaces } from "./trench-places.ts";

const FRAME = 1 / 60;
const [NORTH, SOUTH] = [0, Math.PI];
/** The middle of the trench runs along z = 48, and its walls are 0.9 m away. */
const TRENCH = {
  size_m: 96,
  trenches: [
    [
      [1000, 4830],
      [8600, 4830],
    ],
  ],
};

interface Person {
  x: number;
  z: number;
  heading?: number;
  climbs?: boolean;
}

/** A trench with people in it, who are drawn sixty times a second. */
class Scene {
  readonly ledges = new Ledges();
  readonly places = new TrenchPlaces(this.ledges);
  readonly field: TerrainField;

  constructor(field: TerrainField, ledges = whole) {
    this.field = field;
    this.put(ledges);
  }

  put(ledges: readonly Float32Array[]): void {
    ledges.forEach((ledge, chunk) => {
      this.ledges.replace(chunk, ledge);
    });
  }

  /** Everybody stays where they are for some time. Returns every place of each. */
  live(seconds: number, people: readonly Person[], move = (_: number) => 0): Place[][] {
    const seen: Place[][] = people.map(() => []);
    for (let t = 0; t < seconds - 1e-9; t += FRAME) {
      this.places.start();
      people.forEach(({ x, z, heading = NORTH, climbs = true }, id) => {
        const at = x + move(t);
        const cell = this.field.index(Math.floor(at), Math.floor(z));
        const inTrench = this.field.surface[cell] === Surface.Trench;
        const ground = this.field.heightAt(at, z);
        const wish = { x: at, z, ground, heading, inTrench, climbs };
        seen[id]?.push({ ...this.places.advance(id, wish, FRAME) });
      });
    }
    return seen;
  }

  end(seconds: number, people: readonly Person[]): Place[] {
    return this.live(seconds, people).map((places) => places.at(-1) as Place);
  }
}

const ledgesOf = (field: TerrainField) =>
  Array.from({ length: 9 }, (_, i) => buildChunk(field, i).ledge);
let field: TerrainField;
let whole: Float32Array[];
let floor: number;
beforeAll(async () => {
  ({ field } = await simulate(TRENCH));
  whole = ledgesOf(field);
  floor = field.heightAt(40, 48);
});

describe("whoever stays in a trench", () => {
  test("gets up on the ledge at the wall that they look towards", () => {
    for (const z of [47.4, 48, 48.6]) {
      const [north] = new Scene(field).end(3, [{ x: 40, z, heading: NORTH }]);
      expect(north?.up).toBe(1);
      expect((north?.y ?? 0) - floor).toBeCloseTo(LEDGE_M, 1);
      expect(north?.z).toBeGreaterThan(47.1 + 0.2);
      expect(north?.z).toBeLessThan(47.1 + LEDGE_DEEP_M);
      expect(north?.x).toBeCloseTo(40, 0);
      expect(Math.sin(north?.wall ?? 9)).toBeCloseTo(0, 0);
      expect(Math.cos(north?.wall ?? 9)).toBeCloseTo(1, 1);
      const [south] = new Scene(field).end(3, [{ x: 40, z, heading: SOUTH }]);
      expect(south?.up).toBe(1);
      expect(south?.z).toBeGreaterThan(48.9 - LEDGE_DEEP_M);
      expect(Math.cos(south?.wall ?? 9)).toBeCloseTo(-1, 1);
    }
  });

  test("goes over to the other wall when they turn round", () => {
    const scene = new Scene(field);
    const person = { x: 40, z: 47.5, heading: NORTH };
    expect(scene.end(3, [person])[0]?.z).toBeLessThan(47.8);
    const way = scene.live(5, [{ ...person, heading: SOUTH }])[0] ?? [];
    expect(way.at(-1)?.z).toBeGreaterThan(48.3);
    expect(way.at(-1)?.up).toBe(1);
    // By way of the floor.
    expect(Math.min(...way.map(({ up }) => up))).toBe(0);
  });

  test("does not nervously change walls when they look along the trench", () => {
    const scene = new Scene(field);
    const person = { x: 40, z: 48, heading: Math.PI / 2 };
    scene.end(3, [person]);
    for (let i = 0; i < 12; i++) {
      const heading = Math.PI / 2 + (i % 2 ? 0.2 : -0.2);
      const places = scene.live(0.7, [{ ...person, heading }])[0] ?? [];
      expect(Math.min(...places.map(({ up }) => up))).toBe(1);
    }
  });

  test("stays on the floor with work to do there", () => {
    const [digger] = new Scene(field).end(3, [{ x: 40, z: 47.5, climbs: false }]);
    expect(digger?.up).toBe(0);
    expect(digger?.y).toBeCloseTo(floor, 1);
    expect(digger?.z).toBeCloseTo(48, 0);
    // Which way the trench runs is known on the floor as well.
    const [other] = new Scene(field).end(1, [{ x: 40, z: 48.6, climbs: false }]);
    expect(Math.cos(digger?.wall ?? 9)).toBeCloseTo(1, 1);
    expect(Math.cos(other?.wall ?? 9)).toBeCloseTo(-1, 1);
  });
});

test("getting up and down is a movement and not a jump", () => {
  const scene = new Scene(field);
  const up = scene.live(3, [{ x: 40, z: 48.4 }])[0] ?? [];
  // Then they run off along the trench.
  const down = scene.live(2, [{ x: 40, z: 48.4 }], (t) => 4 * t)[0] ?? [];
  const all = [...up, ...down];
  let climbing = 0;
  for (let i = 1; i < all.length; i++) {
    const [a, b] = [all[i - 1] as Place, all[i] as Place];
    expect(Math.abs(b.y - a.y)).toBeLessThan(0.07);
    expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(0.13);
    if (b.up > a.up) climbing += FRAME;
  }
  expect(climbing).toBeGreaterThan(0.4);
  expect(climbing).toBeLessThan(1);
  expect(all.at(-1)?.up).toBe(0);
});

test("whoever is on their way keeps off the ledges", () => {
  const people = [
    { x: 30, z: 47.2 },
    { x: 34, z: 48.8 },
  ];
  const seen = new Scene(field).live(4, people, (t) => 4 * t);
  for (const places of seen) {
    for (const { z, up } of places.slice(30)) {
      expect(up).toBe(0);
      expect(Math.abs(z - 48)).toBeLessThan(0.9 - LEDGE_DEEP_M);
    }
  }
});

test("a creature keeps to the middle", () => {
  for (const z of [47.3, 48.7]) {
    const [creature] = new Scene(field).end(2, [{ x: 40, z, climbs: false }]);
    expect(Math.abs((creature?.z ?? 0) - 48)).toBeLessThan(0.15);
  }
});

test("nobody stands inside another, not even those from opposite sides", () => {
  // As the simulation places a squad: two rows, 0.75 to 0.95 m from each other.
  const squad = Array.from({ length: 10 }, (_, i) => ({
    x: 40 + Math.floor(i / 2) * 0.95 + (i % 3) * 0.05,
    z: i % 2 ? 47.5 : 48.5,
  }));
  const places = new Scene(field).end(8, squad);
  const gaps = places.flatMap((a, i) =>
    places.slice(i + 1).map((b) => Math.hypot(a.x - b.x, a.z - b.z)),
  );
  expect(Math.min(...gaps)).toBeGreaterThan(0.5);
  expect(places.filter(({ up }) => up === 1)).toHaveLength(squad.length);
  // And nobody far from where they really are.
  places.forEach((place, i) => {
    const person = squad[i];
    expect(Math.hypot(place.x - (person?.x ?? 0), place.z - (person?.z ?? 0))).toBeLessThan(1.5);
  });
});

test("outside of a trench everyone is where the simulation has them", () => {
  const scene = new Scene(field);
  for (const person of [
    { x: 40, z: 60 },
    { x: 40, z: 46.2 },
  ]) {
    const [place] = scene.end(2, [person]);
    expect(place).toMatchObject({ ...person, up: 0, between: false });
    expect(place?.y).toBeCloseTo(field.heightAt(person.x, person.z));
    scene.places.clear();
  }
});

test("those who stand still make room when somebody else comes", () => {
  const scene = new Scene(field);
  const first = { x: 40, z: 47.4 };
  const [alone] = scene.end(4, [first]);
  const [one, two] = scene.end(6, [first, { x: 40.05, z: 47.5 }]);
  if (!alone || !one || !two) throw new Error("nobody");
  expect(Math.hypot(one.x - alone.x, one.z - alone.z)).toBeGreaterThan(0.1);
  expect(Math.hypot(one.x - two.x, one.z - two.z)).toBeGreaterThan(0.5);
});

test("whoever loses the ledge below them comes down to the ground", async () => {
  const { sim, field } = await simulate(TRENCH);
  const scene = new Scene(field);
  const person = { x: 40, z: 47.5 };
  expect(scene.end(3, [person])[0]?.up).toBe(1);
  for (let i = 0; i < 6; i++) explode(sim, 40, 48);
  field.apply(sim.terrain() ?? new ArrayBuffer(0));
  scene.put(ledgesOf(field));
  const [place] = scene.end(2, [person]);
  expect(place).toMatchObject({ x: 40, z: 47.5, up: 0 });
  expect(place?.y).toBeCloseTo(field.heightAt(40, 47.5));
});
