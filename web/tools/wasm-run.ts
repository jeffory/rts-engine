/** Runs a scenario through the WASM build in Node and prints its report. */

import { readdir, readFile } from "node:fs/promises";
import { completeScenario, joinData, SimModule } from "../src/sim/module.ts";

const [path] = process.argv.slice(2);
if (!path) throw new Error("usage: wasm-run <scenario.json>");

const root = new URL("../../", import.meta.url);
const dataFiles = (await readdir(new URL("data/", root))).filter((f) => f.endsWith(".json"));
const [wasm, text, ...texts] = await Promise.all([
  readFile(new URL("web/generated/sim.wasm", root)),
  readFile(path, "utf8"),
  ...dataFiles.map((name) => readFile(new URL(`data/${name}`, root), "utf8")),
]);
const data = joinData(Object.fromEntries(dataFiles.map((name, i) => [name, texts[i] ?? ""])));
const scenario = await completeScenario(text, (name) =>
  readFile(new URL(`scenarios/${name}.json`, root), "utf8"),
);
const { ticks } = JSON.parse(scenario) as { ticks: number };

const sim = await SimModule.create(new Uint8Array(wasm));
sim.load(data, scenario);
const micros: number[] = [];
for (let i = 0; i < ticks; i++) {
  const start = performance.now();
  sim.step(1);
  micros.push((performance.now() - start) * 1000);
}
const total = micros.reduce((sum, us) => sum + us, 0);
micros.sort((a, b) => a - b);
const at = (share: number) => Math.round(micros[Math.round((ticks - 1) * share)] ?? 0);
const timings = { mean_us: Math.round(total / ticks), p99_us: at(0.99), max_us: at(1) };
console.log(JSON.stringify({ ...sim.report(), timings }));
