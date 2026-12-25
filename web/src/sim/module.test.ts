import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, test } from "vitest";
import { TEST_DATA } from "../testing.ts";
import { SimModule } from "./module.ts";
import { decodeRoutes } from "./routes.ts";
import { decodeSnapshot } from "./snapshot.ts";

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
    expect(snapshot.kindOf(0)).toBe(1);
    expect(snapshot.ownerOf(0)).toBe(0);
    expect(snapshot.ownerOf(3)).toBe(1);
    expect(Math.abs(snapshot.xOf(0) - 10)).toBeLessThan(1);
    expect(Math.abs(snapshot.zOf(0) - 20)).toBeLessThan(1);
  });

  test("describes the battle so the renderer can name unit kinds", async () => {
    expect((await loaded()).info()).toEqual({
      map_size_m: 128,
      unit_kinds: [
        { name: "squad", radius_cm: 35 },
        { name: "truck", radius_cm: 150 },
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
    expect(decodeRoutes(sim.routes([0, 1]))).toEqual([
      { unit: 0, points: [], places: [] },
      { unit: 1, points: [], places: [] },
    ]);
    sim.command(1, { move: { units: [1], to_cm: [9000, 7000] } });
    sim.command(1, { move: { units: [1], to_cm: [9000, 3000], queue: true } });
    sim.step(1);
    const [route] = decodeRoutes(sim.routes([1]));
    expect(route?.places).toHaveLength(3);
    expect(Math.abs((route?.points[0]?.[0] ?? 0) - 60)).toBeLessThan(3);
    expect(route?.points.at(-1)).toEqual([90, 30]);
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
