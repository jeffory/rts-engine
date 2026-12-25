/** Test helper: real terrain, shaped by the real simulation. */

import { readFile } from "node:fs/promises";
import { type Action, joinData, SimModule } from "../sim/module.ts";
import { TEST_FILES } from "../testing.ts";
import { TerrainField } from "./field.ts";

export type Explosion = Extract<Action, { explode: unknown }>["explode"];

/** `more` goes into the scenario. `patch` is the whole map as it was sent. */
export async function simulate(
  map: object,
  more: object = {},
): Promise<{ sim: SimModule; field: TerrainField; patch: ArrayBuffer }> {
  const root = new URL("../../../", import.meta.url);
  const [wasm, maps] = await Promise.all([
    readFile(new URL("web/generated/sim.wasm", root)),
    readFile(new URL("data/maps.json", root), "utf8"),
  ]);
  const sim = await SimModule.create(new Uint8Array(wasm));
  const scenario = { name: "t", seed: 1, ticks: 1, map, units: [], sandbox: true, ...more };
  sim.load(joinData({ ...TEST_FILES, maps }), JSON.stringify(scenario));
  const field = new TerrainField();
  const patch = sim.terrain() ?? new ArrayBuffer(0);
  field.apply(patch);
  return { sim, field, patch };
}

export function explode(sim: SimModule, x: number, z: number, radius = 3, depth = 1): void {
  sim.command(0, {
    explode: { at_cm: [x * 100, z * 100], radius_cm: radius * 100, depth_cm: depth * 100 },
  });
  sim.step(1);
}
