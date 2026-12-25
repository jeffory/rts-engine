import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, test } from "vitest";
import { joinData, SimModule } from "./module.ts";
import { decodeSnapshot } from "./snapshot.ts";

const DATA = joinData({
  "data/units.json": JSON.stringify({
    squad: { members: 3, speed_cm_s: 400, spacing_cm: 150 },
    truck: { members: 1, speed_cm_s: 1000, spacing_cm: 400 },
  }),
});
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
  sim.load(DATA, SCENARIO, seed);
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
      unit_kinds: ["squad", "truck"],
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
    sim.step(20);
    expect(decodeSnapshot(sim.snapshot()).xOf(0)).toBeGreaterThan(start + 9);
  });

  test("a seed above 2^53 survives the crossing", async () => {
    const seed = 2n ** 63n + 1n;
    expect((await loaded(seed)).hash()).not.toBe((await loaded(seed + 1n)).hash());
  });

  test("bad input is reported with the reason", async () => {
    const sim = await SimModule.create(wasm);
    expect(() => sim.load(DATA, '{"name": 5}')).toThrow(/scenario/);
  });

  test('a panic surfaces its message instead of a bare "unreachable"', async () => {
    const sim = await SimModule.create(wasm);
    expect(() => sim.step(1)).toThrow(/no scenario loaded/);
  });
});
