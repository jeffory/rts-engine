import { expect, type Page, test } from "@playwright/test";
import type { SoundName } from "../src/audio/catalogue.ts";
import { openAt } from "./battle.ts";

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const camera = (page: Page, x: number, z: number, distance: number) =>
  page.evaluate((pose) => window.rts?.camera(pose), { x, z, distance });
const mines = async (page: Page) => (await page.evaluate(() => window.rts?.mines())) ?? [];
/** Goes on until so many are known. Returns whether that happened. */
const until = (page: Page, count: number, how: "more" | "fewer") =>
  page.evaluate(
    async ([count, how]) => {
      for (let i = 0; i < 300; i++) {
        await window.rts?.step(2);
        await window.rts?.rendered();
        const known = window.rts?.mines().length ?? 0;
        if (how === "more" ? known > count : known < count) return true;
      }
      return false;
    },
    [count, how] as const,
  );
const programs = (page: Page) =>
  page.evaluate(async () => {
    await window.rts?.rendered();
    return window.rts?.cost().programs;
  });

/** In `mines-laid` all are in the ground by then, and enemies set out. */
const [LAID, COMING] = [1300, 1400];

test("mines are laid one by one, and go off under whoever comes", async ({ page }, info) => {
  const problems = await openAt(page, "mines-laid", 5, { fog: false });
  await camera(page, 64, 65, 34);
  const before = await programs(page);

  await step(page, 445);
  await page.screenshot({ path: info.outputPath("laying.png") });
  const some = (await mines(page)).length;
  expect(some).toBeGreaterThan(0);

  await step(page, LAID - 450);
  const all = await mines(page);
  expect(all.length).toBeGreaterThan(some);
  expect(all.every(({ own }) => own)).toBe(true);
  await page.screenshot({ path: info.outputPath("laid.png") });

  await step(page, COMING - LAID);
  expect(await until(page, all.length, "fewer")).toBe(true);
  await page.evaluate(() => window.rts?.resume());
  await page.waitForTimeout(250);
  await page.evaluate(() => window.rts?.pause());
  await page.screenshot({ path: info.outputPath("off.png") });
  expect(await programs(page), "a shader was compiled").toBe(before);
  expect(problems).toEqual([]);
});

test("those of the enemy are only shown once engineers have found them", async ({ page }, info) => {
  const problems = await openAt(page, "mines-found", 5);
  await camera(page, 64, 68, 40);
  expect(await mines(page)).toEqual([]);
  expect(await until(page, 7, "more")).toBe(true);
  expect((await mines(page)).some(({ own }) => own)).toBe(false);
  await page.screenshot({ path: info.outputPath("found.png") });
  expect(problems).toEqual([]);
});

test("mines are heard when they are set, and when they go off", async ({ page }) => {
  const problems = await openAt(page, "mines-laid", 5, { fog: false });
  const heard = async (sound: SoundName) =>
    (await page.evaluate(() => window.rts?.sounds()))?.heard[sound] ?? 0;
  await camera(page, 64, 65, 40);
  // Sounds need a click.
  await page.mouse.click(800, 200);
  await page.evaluate(() => window.rts?.resume());
  await expect.poll(() => heard("mine-arm"), { timeout: 20_000 }).toBeGreaterThan(0);
  expect(await heard("mine-blast")).toBe(0);
  await page.evaluate(() => window.rts?.pause());
  const tick = await page.evaluate(() => window.rts?.state().tick ?? 0);
  await step(page, COMING - tick);
  await page.evaluate(() => window.rts?.resume(2));
  await expect.poll(() => heard("mine-blast"), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});
