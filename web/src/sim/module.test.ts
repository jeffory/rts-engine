import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, test } from "vitest";
import { TEST_DATA } from "../testing.ts";
import { SimModule } from "./module.ts";
import { decodeRoutes } from "./routes.ts";
import {
  type BattleEvent,
  decodeSnapshot,
  healthIn,
  isDigging,
  suppressionIn,
  weaponIn,
} from "./snapshot.ts";
import { decodeLinesOfFire, decodeWorth } from "./tactics.ts";
import { decodeTrenches } from "./trenches.ts";

const SCENARIO = JSON.stringify({
  name: "bindings",
  seed: 4,
  ticks: 100,
  map: { size_m: 128 },
  sandbox: true,
  units: [
    { player: 0, kind: "truck", at_cm: [1000, 2000] },
    { player: 1, kind: "squad", at_cm: [6000, 7000] },
  ],
});

let wasm: Uint8Array<ArrayBuffer>;
beforeAll(async () => {
  wasm = new Uint8Array(await readFile(new URL("../../generated/sim.wasm", import.meta.url)));
});

async function loaded(seed?: bigint): Promise<SimModule> {
  const sim = await SimModule.create(wasm);
  sim.load(TEST_DATA, SCENARIO, seed);
  return sim;
}

describe("SimModule", () => {
  test("the module needs nothing from its host", async () => {
    expect(WebAssembly.Module.imports(await WebAssembly.compile(wasm))).toEqual([]);
  });

  test("snapshots decode to the units the scenario placed", async () => {
    const snapshot = decodeSnapshot((await loaded()).snapshot());
    expect(snapshot.tick).toBe(0);
    expect([...snapshot.ids]).toEqual([0, 1, 2, 3]);
    expect([...snapshot.unitIds]).toEqual([0, 1, 1, 1]);
    expect(snapshot.kindOf(0)).toBe(2);
    expect(snapshot.ownerOf(0)).toBe(0);
    expect(snapshot.ownerOf(3)).toBe(1);
    expect(Math.abs(snapshot.xOf(0) - 10)).toBeLessThan(1);
    expect(Math.abs(snapshot.zOf(0) - 20)).toBeLessThan(1);
  });

  test("describes the battle so the renderer can name unit kinds", async () => {
    expect((await loaded()).info()).toEqual({
      map_size_m: 128,
      unit_kinds: [
        { name: "sappers", radius_cm: 35, digs: true, uses_cover: true, members: 3 },
        { name: "squad", radius_cm: 35, digs: false, uses_cover: true, members: 3 },
        { name: "truck", radius_cm: 150, digs: false, uses_cover: false, members: 1 },
      ],
      weapons: [
        { name: "mortar", range_cm: 9000, blast_cm: 400 },
        { name: "rifle", range_cm: 5000, blast_cm: 0 },
      ],
      sandbox: true,
    });
  });

  test("commands move units, and other players cannot give them", async () => {
    const sim = await loaded();
    const start = decodeSnapshot(sim.snapshot()).xOf(0);
    sim.command(1, { move: { units: [0], to_cm: [9000, 2000] } });
    sim.step(20);
    expect(decodeSnapshot(sim.snapshot()).xOf(0)).toBe(start);
    sim.command(0, { move: { units: [0], to_cm: [9000, 2000] } });
    sim.step(40);
    expect(decodeSnapshot(sim.snapshot()).xOf(0)).toBeGreaterThan(start + 9);
  });

  test("snapshots say which way a unit faces", async () => {
    const sim = await loaded();
    sim.command(0, { move: { units: [0], to_cm: [9000, 2000] } });
    sim.step(40);
    const snapshot = decodeSnapshot(sim.snapshot());
    expect(snapshot.facingXOf(0)).toBeCloseTo(1, 1);
    expect(snapshot.facingZOf(0)).toBeCloseTo(0, 1);
  });

  test("routes lead from a unit to its place and its queued orders", async () => {
    const sim = await loaded();
    expect(decodeRoutes(sim.query({ routes: { units: [0, 1] } }))).toEqual([
      { unit: 0, points: [], places: [] },
      { unit: 1, points: [], places: [] },
    ]);
    sim.command(1, { move: { units: [1], to_cm: [9000, 7000] } });
    sim.command(1, { move: { units: [1], to_cm: [9000, 3000], queue: true } });
    sim.step(1);
    const [route] = decodeRoutes(sim.query({ routes: { units: [1] } }));
    expect(route?.places).toHaveLength(3);
    expect(Math.abs((route?.points[0]?.[0] ?? 0) - 60)).toBeLessThan(3);
    expect(route?.points.at(-1)).toEqual([90, 30]);
  });

  test("a trench preview marks what is blocked, and a plan shows how far it has come", async () => {
    const sim = await SimModule.create(wasm);
    const scenario = {
      name: "t",
      seed: 1,
      ticks: 1,
      map: {
        size_m: 96,
        walls: [
          {
            line_cm: [
              [3000, 3050],
              [3000, 3051],
            ],
            height_cm: 300,
          },
        ],
      },
      units: [{ player: 0, kind: "sappers", at_cm: [2000, 2700] }],
    };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    const line_cm: [number, number][] = [
      [2000, 3050],
      [3500, 3050],
    ];
    const [preview] = decodeTrenches(sim.query({ trench_preview: { line_cm } }));
    expect(preview?.sections).toHaveLength(15);
    expect(preview?.sections[0]).toMatchObject({ x: 20.5, z: 30.5, state: "open", left: 1.6 });
    expect(preview?.sections[0]?.heading).toBeCloseTo(Math.PI / 2);
    expect(preview?.sections[9]?.state).toBe("blocked");

    const before = decodeSnapshot(sim.snapshot()).trenchChanges;
    sim.command(0, { dig: { units: [0], line_cm } });
    sim.step(150);
    const snapshot = decodeSnapshot(sim.snapshot());
    expect(snapshot.trenchChanges).toBeGreaterThan(before);
    expect(Array.from(snapshot.packed).some(isDigging)).toBe(true);
    expect(snapshot.ownerOf(0)).toBe(0);
    const [plan] = decodeTrenches(sim.query("trenches"));
    expect(plan).toMatchObject({ id: 0, owner: 0 });
    expect(plan?.sections[0]?.left).toBeLessThan(1.6);
  });

  test("a fight shows up as shots, wounds, fear and deaths", async () => {
    const sim = await SimModule.create(wasm);
    const units = [
      { player: 0, kind: "squad", at_cm: [5000, 3000] },
      { player: 1, kind: "squad", at_cm: [5000, 5500] },
    ];
    const fight = { name: "f", seed: 1, ticks: 1, map: { size_m: 96 }, units };
    sim.load(TEST_DATA, JSON.stringify(fight));
    sim.step(15);
    const [line] = decodeLinesOfFire(sim.query("lines_of_fire"));
    expect(line).toMatchObject({ owner: 0, protection: 0 });
    expect((line?.to[1] ?? 0) - (line?.from[1] ?? 0)).toBeGreaterThan(20);

    const events: BattleEvent[] = [];
    let [weakest, most] = [100, 0];
    for (let i = 0; i < 300; i++) {
      sim.step(2);
      const now = decodeSnapshot(sim.snapshot());
      events.push(...now.events);
      for (const state of now.state) {
        weakest = Math.min(weakest, healthIn(state));
        most = Math.max(most, suppressionIn(state));
        expect(weaponIn(state)).toBe(1);
      }
    }
    expect(weakest).toBeLessThan(100);
    expect(most).toBeGreaterThan(0);
    const shot = events.find((event) => event.type === "shot");
    expect(shot).toMatchObject({ weapon: 1 });
    expect(Math.abs((shot?.x ?? 0) - 50)).toBeLessThan(4);
    // Every tick is there, not only those that a snapshot was taken after.
    expect(new Set(events.map(({ tick }) => tick % 2)).size).toBe(2);
    const dead = events.filter((event) => event.type === "death");
    expect(dead.length).toBeGreaterThanOrEqual(3);
    expect(dead[0]).toMatchObject({ kind: 1, weapon: 1 });
  });

  test("places tell where soldiers would stand, and how safe that is", async () => {
    const sim = await loaded();
    const ask = (player: number, units: number[]) =>
      decodeWorth(sim.query({ places: { player, units, to_cm: [8000, 7000] } }));
    const places = ask(1, [1]);
    expect(places).toHaveLength(3);
    for (const { x, z, value } of places) {
      expect(Math.hypot(x - 80, z - 70)).toBeLessThan(4);
      expect(value).toBe(0);
    }
    expect(ask(0, [0])).toMatchObject([{ value: -1 }]);
    expect(ask(0, [1])).toEqual([]);
    expect(decodeWorth(sim.query("claims"))).toHaveLength(4);
  });

  test("a seed above 2^53 survives the crossing", async () => {
    const seed = 2n ** 63n + 1n;
    expect((await loaded(seed)).hash()).not.toBe((await loaded(seed + 1n)).hash());
  });

  test("bad input is reported with the reason", async () => {
    const sim = await SimModule.create(wasm);
    expect(() => sim.load(TEST_DATA, '{"name": 5}')).toThrow(/scenario/);
  });

  test('a panic surfaces its message instead of a bare "unreachable"', async () => {
    const sim = await SimModule.create(wasm);
    expect(() => sim.step(1)).toThrow(/no scenario loaded/);
  });
});
