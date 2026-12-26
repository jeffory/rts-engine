import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

/** Steps on until so many ticks have passed since the beginning. */
const runTo = (page: Page, tick: number) =>
  page.evaluate(async (tick) => {
    const now = window.rts?.state().tick ?? 0;
    await window.rts?.step(tick - now);
    await window.rts?.rendered();
  }, tick);
const doing = (page: Page) => page.locator("#selection .doing");
const mark = (page: Page) => page.locator("#selection .single [data-plight]");
/** Where the bunkers are that are finished or not, and damaged or not. */
const bunkers = async (page: Page, wanted: { finished?: boolean; whole?: boolean }) => {
  const all = await page.evaluate(() => window.rts?.structures() ?? []);
  const { finished, whole } = wanted;
  const right = all.filter((s) => finished === undefined || s.finished === finished);
  const found = right.filter((s) => whole === undefined || (s.health === 100) === whole);
  return found.map(({ x }) => Math.round(x)).sort((a, b) => a - b);
};

/** With the squad selected that gets an order, and what there is to do in view. */
async function watch(page: Page, scenario: string): Promise<string[]> {
  const problems = await openAt(page, scenario, 200);
  await page.evaluate(() => {
    window.rts?.select([0]);
    window.rts?.camera({ x: 132, z: 121, distance: 66, heading: 0 });
  });
  await page.waitForTimeout(700);
  return problems;
}

test("after one order a squad finishes two more bunkers and a trench", async ({ page }, info) => {
  const problems = await watch(page, "more-building");
  await expect(doing(page)).toHaveText(/^Building a bunker, \d+%$/);

  // The first one takes them 30 seconds.
  await runTo(page, 760);
  expect(await bunkers(page, { finished: true })).toEqual([116, 128]);
  await expect(doing(page)).toHaveText(/^Building another bunker, [1-9]\d*%$/);
  await expect(mark(page)).toHaveAttribute("data-plight", "build");
  await page.screenshot({ path: info.outputPath("next-bunker.png") });

  await runTo(page, 2_050);
  expect(await bunkers(page, { finished: true })).toEqual([116, 128, 140, 152]);
  await expect(doing(page)).toHaveText(/^Digging another trench, [1-9]\d*%$/);
  await expect(mark(page)).toHaveAttribute("data-plight", "dig");
  await page.screenshot({ path: info.outputPath("trench.png") });

  await runTo(page, 2_700);
  expect(await page.evaluate(() => window.rts?.trenches())).toEqual([]);
  expect(await bunkers(page, { finished: false })).toEqual([180]);
  expect(await bunkers(page, { finished: true, whole: false })).toEqual([116]);
  await expect(doing(page)).toHaveText("Waiting for orders");
  await expect(mark(page)).toHaveAttribute("data-plight", "idle");
  await page.screenshot({ path: info.outputPath("done.png") });
  expect(problems).toEqual([]);
});

test("a squad that was sent to repair goes on to the other damaged bunkers", async ({
  page,
}, info) => {
  const problems = await watch(page, "more-repairs");
  await expect(doing(page)).toHaveText(/^Mending a bunker, \d+%$/);
  await runTo(page, 450);
  await expect(doing(page)).toHaveText(/^Mending another bunker, \d+%$/);
  await page.screenshot({ path: info.outputPath("repairs.png") });
  await runTo(page, 1_600);
  expect(await bunkers(page, { whole: false })).toEqual([134, 180]);
  await expect(doing(page)).toHaveText("Waiting for orders");
  expect(problems).toEqual([]);
});
