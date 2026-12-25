import { execFileSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { open } from "./battle.ts";

const ROOT = new URL("../../", import.meta.url);
test("the browser reaches the same state hash as the native build", async ({ page }) => {
  const problems = await open(page, "moving-dots");
  const args = ["run", "scenarios/moving-dots.json", "--seed", "42"];
  const native = JSON.parse(
    execFileSync("target/release/sim-cli", args, { cwd: ROOT, encoding: "utf8" }),
  ) as { hashes: [number, string][] };

  const hash = await page.evaluate(async () => {
    await window.rts?.pause();
    await window.rts?.load("moving-dots", 42);
    await window.rts?.step(2000);
    return window.rts?.hash();
  });
  expect(hash).toBe(native.hashes.find(([tick]) => tick === 2000)?.[1]);
  expect(problems).toEqual([]);
});

test("the battle runs at 20 ticks per second and stops when paused", async ({ page }) => {
  await open(page, "moving-dots");
  // Snapshots queue up while the first frames compile shaders, so start late.
  const rate = await page.evaluate(async () => {
    const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
    const sample = () => ({ at: performance.now(), tick: window.rts?.state().tick ?? 0 });
    await sleep(1000);
    const from = sample();
    await sleep(3000);
    const to = sample();
    return ((to.tick - from.tick) / (to.at - from.at)) * 1000;
  });
  expect(rate).toBeGreaterThan(19);
  expect(rate).toBeLessThan(21);

  const tick = () => page.evaluate(() => window.rts?.state().tick ?? 0);
  await page.evaluate(() => window.rts?.pause());
  const paused = await tick();
  await page.waitForTimeout(300);
  expect(await tick()).toBe(paused);
});

test("a command from the page moves only the unit it names", async ({ page }) => {
  await open(page, "moving-dots");
  const moved = await page.evaluate(async () => {
    const rts = window.rts;
    if (!rts) throw new Error("no debug API");
    await rts.pause();
    await rts.load("moving-dots");
    const before = rts.state().entities;
    await rts.command(0, { move: { units: [76], to_cm: [12800, 12800] } });
    await rts.step(1);
    const after = rts.state().entities;
    return after.filter((e, i) => e.unit === 76 && e.x !== before[i]?.x).length;
  });
  expect(moved).toBe(1);
});

test("a replay saved in the browser verifies natively", async ({ page }, info) => {
  await open(page, "moving-dots");
  const replay = await page.evaluate(async () => {
    const rts = window.rts;
    if (!rts) throw new Error("no debug API");
    await rts.pause();
    await rts.step(137);
    await rts.command(1, { move: { units: [1, 3], to_cm: [2000, 2000], queue: false } });
    await rts.step(400);
    return rts.replay();
  });
  const saved = info.outputPath("saved.replay.json");
  await writeFile(saved, replay);
  const result = execFileSync("target/release/sim-cli", ["replay", saved], {
    cwd: ROOT,
    encoding: "utf8",
  });
  expect(JSON.parse(result)).toMatchObject({ passed: true });
});
