import { expect, type Page, test } from "@playwright/test";
import type { SoundName } from "../src/audio/catalogue.ts";
import { Surface } from "../src/terrain/surface.ts";
import { openAt } from "./battle.ts";

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const surfaceAt = (page: Page, x: number, z: number) =>
  page.evaluate(([x, z]) => window.rts?.surfaceAt(x, z), [x, z] as const);
const heightAt = (page: Page, x: number, z: number) =>
  page.evaluate(([x, z]) => window.rts?.heightAt(x, z), [x, z] as const);
const camera = (page: Page, x: number, z: number, distance: number) =>
  page.evaluate((pose) => window.rts?.camera(pose), { x, z, distance });
const cost = (page: Page) =>
  page.evaluate(async () => {
    await window.rts?.rendered();
    return window.rts?.cost() ?? { triangles: 0, programs: 0 };
  });

/** The wire in `wire-crossed` runs from west to east here, and who crosses it where. */
const [WIRE_Z, TANK_X, SQUAD_X] = [64.5, 72.5, 56.5];
/** All three set out then. */
const CROSSING = 1100;

test("wire is laid piece by piece, and flat where a tank was", async ({ page }, info) => {
  const problems = await openAt(page, "wire-crossed", 5, { fog: false });
  await camera(page, 64, 65, 34);
  const before = await cost(page);

  await step(page, 395);
  await page.screenshot({ path: info.outputPath("laying.png") });
  const row = await page.evaluate(
    (z) => Array.from({ length: 38 }, (_, i) => window.rts?.surfaceAt(45.5 + i, z)),
    WIRE_Z,
  );
  expect(row).toContain(Surface.Wire2);
  expect(row, "it is not finished yet").toContain(Surface.Soil);

  await step(page, CROSSING - 400);
  const laid = await cost(page);
  expect(laid.triangles).toBeGreaterThan(before.triangles);
  for (const x of [46.5, SQUAD_X, 64.5, TANK_X, 82.5])
    expect(await surfaceAt(page, x, WIRE_Z), `${x}`).toBe(Surface.Wire2);
  expect(await heightAt(page, 64.5, WIRE_Z), "nobody stands on it").toBe(0);
  await page.screenshot({ path: info.outputPath("laid.png") });

  await step(page, 1900 - CROSSING);
  await page.screenshot({ path: info.outputPath("crossed.png") });
  expect(await surfaceAt(page, TANK_X, WIRE_Z)).toBe(Surface.FlatWire);
  expect(await surfaceAt(page, SQUAD_X, WIRE_Z)).toBe(Surface.Wire2);
  expect((await cost(page)).programs, "a shader was compiled").toBe(before.programs);
  expect(problems).toEqual([]);
});

test("stakes, rattling and crushed wire are heard", async ({ page }) => {
  const problems = await openAt(page, "wire-crossed", 100, { fog: false });
  const heard = async (sound: SoundName) =>
    (await page.evaluate(() => window.rts?.sounds()))?.heard[sound] ?? 0;
  await camera(page, 64, 65, 40);
  // Sounds need a click.
  await page.mouse.click(800, 200);
  await page.evaluate(() => window.rts?.resume());
  await expect.poll(() => heard("stake"), { timeout: 15_000 }).toBeGreaterThan(1);
  expect(await heard("wire-rattle")).toBe(0);
  await page.evaluate(() => window.rts?.pause());
  const tick = await page.evaluate(() => window.rts?.state().tick ?? 0);
  await step(page, CROSSING - tick);
  await page.evaluate(() => window.rts?.resume(2));
  await expect.poll(() => heard("wire-crush"), { timeout: 30_000 }).toBeGreaterThan(0);
  await expect.poll(() => heard("wire-rattle"), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test("what a tank flattened out of sight stands until somebody looks", async ({ page }, info) => {
  const problems = await openAt(page, "broken-unseen", 1);
  /** Where the tank drives over the sandbags and over the wire. */
  const [x, WALL, WIRE] = [80.5, 48.5, 40.5];
  await camera(page, 80, 46, 40);
  expect(await heightAt(page, x, WALL)).toBeGreaterThan(0.8);
  expect(await surfaceAt(page, x, WIRE)).toBe(Surface.Wire2);

  await step(page, 598);
  await page.screenshot({ path: info.outputPath("unseen.png") });
  expect(await heightAt(page, x, WALL), "nobody has seen it fall").toBeGreaterThan(0.8);
  expect(await surfaceAt(page, x, WIRE)).toBe(Surface.Wire2);
  // It is flat all the same, as the same battle without fog shows.
  await page.evaluate(() => window.rts?.load("broken-unseen", undefined, { fog: false }));
  await step(page, 599);
  expect(await heightAt(page, x, WALL)).toBe(0);
  expect(await surfaceAt(page, x, WIRE)).toBe(Surface.FlatWire);
  expect(problems).toEqual([]);
});

test("whoever comes to look sees what lies flat", async ({ page }, info) => {
  const problems = await openAt(page, "broken-unseen", 599);
  const [x, WALL, WIRE] = [80.5, 48.5, 40.5];
  await camera(page, 80, 46, 40);
  expect(await heightAt(page, x, WALL)).toBeGreaterThan(0.8);
  await step(page, 500);
  await page.screenshot({ path: info.outputPath("seen.png") });
  expect(await heightAt(page, x, WALL)).toBe(0);
  expect(await surfaceAt(page, x, WIRE)).toBe(Surface.FlatWire);
  expect(await heightAt(page, 70.5, WALL), "the rest still stands").toBeGreaterThan(0.8);
  expect(problems).toEqual([]);
});
