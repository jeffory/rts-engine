/** Runs a scenario through the WASM build in Node and prints its report. */

import { readFile } from "node:fs/promises";
import { SimModule } from "../src/sim/module.ts";

const [path] = process.argv.slice(2);
if (!path) throw new Error("usage: wasm-run <scenario.json>");

const root = new URL("../../", import.meta.url);
const [wasm, units, scenario] = await Promise.all([
  readFile(new URL("web/generated/sim.wasm", root)),
  readFile(new URL("data/units.json", root), "utf8"),
  readFile(path, "utf8"),
]);
const { ticks } = JSON.parse(scenario) as { ticks: number };

const sim = await SimModule.create(new Uint8Array(wasm));
sim.load(units, scenario);
const start = performance.now();
sim.step(ticks);
const meanUs = ((performance.now() - start) / ticks) * 1000;
console.log(
  JSON.stringify({ ...sim.report(), timings: { mean_us: Math.round(meanUs * 10) / 10 } }),
);
