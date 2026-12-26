/**
 * Runs a scenario through the WASM build in Node and prints its report. With
 * `--watch` also how long it takes to tell player 0 about it, tick by tick.
 */

import { readdir, readFile } from "node:fs/promises";
import { completeScenario, GroundModule, joinData, SimModule } from "../src/sim/module.ts";

const [path, option] = process.argv.slice(2);
if (!path) throw new Error("usage: wasm-run <scenario.json> [--watch]");
const watch = option === "--watch";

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
const ground = watch ? await GroundModule.create(new Uint8Array(wasm)) : undefined;
if (watch) sim.watchAs(0);
ground?.begin(sim.map());

const timed = <T>(into: number[], work: () => T): T => {
  const start = performance.now();
  const result = work();
  into.push((performance.now() - start) * 1000);
  return result;
};
const steps: number[] = [];
const snapshots: number[] = [];
const looks: number[] = [];
for (let i = 0; i < ticks; i++) {
  timed(steps, () => sim.step(1));
  if (!ground) continue;
  const { eyes, terrain } = timed(snapshots, () => {
    sim.snapshot();
    return { eyes: sim.eyes(), terrain: sim.terrain() };
  });
  timed(looks, () => {
    if (terrain) ground.change(terrain);
    ground.look(eyes);
    ground.terrain();
    ground.picture();
  });
}

function timings(micros: number[]) {
  const total = micros.reduce((sum, us) => sum + us, 0);
  micros.sort((a, b) => a - b);
  const at = (share: number) => Math.round(micros[Math.round((ticks - 1) * share)] ?? 0);
  return { mean_us: Math.round(total / ticks), p99_us: at(0.99), max_us: at(1) };
}
const more = watch && { snapshots: timings(snapshots), looks: timings(looks) };
console.log(JSON.stringify({ ...sim.report(), timings: timings(steps), ...more }));
