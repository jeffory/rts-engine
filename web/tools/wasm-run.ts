/** Runs a scenario through the WASM build in Node and prints its report. */

import { readdir, readFile } from "node:fs/promises";
import { joinData, SimModule } from "../src/sim/module.ts";

const [path] = process.argv.slice(2);
if (!path) throw new Error("usage: wasm-run <scenario.json>");

const root = new URL("../../", import.meta.url);
const dataFiles = (await readdir(new URL("data/", root))).filter((f) => f.endsWith(".json"));
const [wasm, scenario, ...texts] = await Promise.all([
  readFile(new URL("web/generated/sim.wasm", root)),
  readFile(path, "utf8"),
  ...dataFiles.map((name) => readFile(new URL(`data/${name}`, root), "utf8")),
]);
const data = joinData(Object.fromEntries(dataFiles.map((name, i) => [name, texts[i] ?? ""])));
const { ticks } = JSON.parse(scenario) as { ticks: number };

const sim = await SimModule.create(new Uint8Array(wasm));
sim.load(data, scenario);
const start = performance.now();
sim.step(ticks);
const meanUs = ((performance.now() - start) / ticks) * 1000;
console.log(
  JSON.stringify({ ...sim.report(), timings: { mean_us: Math.round(meanUs * 10) / 10 } }),
);
