/**
 * Lets battles of 400 run for a long time and watches whether memory grows.
 *
 * usage: soak.ts [minutes] [scenario] [ticks per battle]
 *
 * Each battle runs at normal speed, and starts again when its ticks are over.
 * Every half minute it collects garbage, then adds up the private memory of the
 * browser's processes and what the page itself still holds. Fails if the last
 * third of the run needs noticeably more than the middle third of either, or if
 * the page complains about anything.
 */

import { readFile } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const [minutes = "20", scenario = "big-battle", length = "1800"] = process.argv.slice(2);
const SAMPLE_MS = 30_000;
/** More growth than this between the two thirds is a leak. */
const MOST_GROWTH = 0.05;

const server = await createServer({
  configFile: "e2e/vite.config.ts",
  // Editing files meanwhile must not reload the page.
  server: { port: 5198, strictPort: true, hmr: false, watch: null },
  logLevel: "error",
});
await server.listen();
const browser = await chromium.launch({
  channel: "chromium",
  args: [
    "--use-angle=vulkan",
    "--enable-features=Vulkan",
    "--ignore-gpu-blocklist",
    // The engine's reserve for short-lived objects grows in steps of many
    // megabytes, at any time. With a fixed size only the game can grow.
    "--js-flags=--expose-gc --min-semi-space-size=16 --max-semi-space-size=16",
  ],
});
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const problems: string[] = [];
page.on("pageerror", (error) => problems.push(error.message));
page.on("console", (m) => {
  if (m.type() === "error") problems.push(m.text());
});
await page.goto(`http://localhost:5198/?scenario=${scenario}`);
await page.waitForFunction(() => window.rts !== undefined);
await page.evaluate(async () => {
  await window.rts?.rendered();
  window.rts?.camera({ x: 130, z: 128, distance: 105 });
});

const system = await browser.newBrowserCDPSession();
const tab = await page.context().newCDPSession(page);

/** The page and the worker each have a heap, and each has to be told. */
function collect(): void {
  (globalThis as unknown as { gc(): void }).gc();
}

/** Memory in megabytes that no other process shares, by type of process. */
async function memory(): Promise<Record<string, number>> {
  await Promise.all([page.evaluate(collect), ...page.workers().map((w) => w.evaluate(collect))]);
  const { processInfo } = await system.send("SystemInfo.getProcessInfo");
  const sums: Record<string, number> = {};
  for (const { id, type } of processInfo) {
    const status = await readFile(`/proc/${id}/status`, "utf8").catch(() => "");
    const kilobytes = Number(/^RssAnon:\s+(\d+)/m.exec(status)?.[1] ?? 0);
    sums[type] = (sums[type] ?? 0) + kilobytes / 1024;
  }
  return sums;
}

interface Sample {
  minute: number;
  renderer: number;
  gpu: number;
  /** Objects and array data that the page still uses. */
  held: number;
  geometries: number;
}
const samples: Sample[] = [];
let battles = 1;
const start = Date.now();
while (Date.now() - start < Number(minutes) * 60_000) {
  await page.waitForTimeout(SAMPLE_MS);
  const now = await page.evaluate(() => ({
    tick: window.rts?.state().tick ?? 0,
    geometries: window.rts?.cost().geometries ?? 0,
  }));
  if (now.tick >= Number(length)) {
    await page.evaluate((name) => window.rts?.load(name), scenario);
    battles++;
  }
  const { renderer = 0, GPU: gpu = 0 } = await memory();
  const { usedSize, backingStorageSize } = await tab.send("Runtime.getHeapUsage");
  const sample = {
    minute: Math.round((Date.now() - start) / 6_000) / 10,
    renderer: Math.round(renderer),
    gpu: Math.round(gpu),
    held: Math.round((usedSize + backingStorageSize) / 2 ** 20),
    geometries: now.geometries,
  };
  samples.push(sample);
  console.log(JSON.stringify(sample));
}
await browser.close();
await server.close();

const third = Math.floor(samples.length / 3);
const mean = (part: Sample[], of: "renderer" | "gpu" | "held") =>
  part.reduce((sum, sample) => sum + sample[of], 0) / part.length;
const growth = Object.fromEntries(
  (["renderer", "gpu", "held"] as const).map((of) => {
    const [middle, last] = [samples.slice(third, 2 * third), samples.slice(-third)];
    return [of, Math.round((mean(last, of) / mean(middle, of) - 1) * 1000) / 1000];
  }),
);
const passed = problems.length === 0 && Object.values(growth).every((g) => g < MOST_GROWTH);
console.log(JSON.stringify({ minutes: Number(minutes), battles, growth, problems, passed }));
process.exit(passed ? 0 : 1);
