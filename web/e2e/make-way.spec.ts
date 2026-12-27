import { expect, type Page, test } from "@playwright/test";
import { openAt, placeBunker } from "./battle.ts";

type Point = readonly [x: number, z: number];

/** Steps on until so many ticks have passed since the beginning. */
const runTo = (page: Page, tick: number) =>
  page.evaluate(async (tick) => {
    const now = window.rts?.state().tick ?? 0;
    await window.rts?.step(tick - now);
    await window.rts?.rendered();
  }, tick);
const select = (page: Page, unit: number) =>
  page.evaluate((unit) => window.rts?.select([unit]), unit);
const structures = (page: Page) => page.evaluate(() => window.rts?.structures() ?? []);
const doing = (page: Page) => page.locator("#selection .doing");

async function hover(page: Page, [x, z]: Point): Promise<void> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  await page.mouse.move(at.x, at.y);
}

/** How far a unit of one vehicle is from a point. */
const away = (page: Page, unit: number, [x, z]: Point) =>
  page.evaluate(
    ([unit, x, z]) => {
      const it = window.rts?.state().entities.find((e) => e.unit === unit);
      return Math.hypot((it?.x ?? 0) - x, (it?.z ?? 0) - z);
    },
    [unit, x, z] as const,
  );

/** What stands where: see `scenarios/make-way.json`. */
const [ENGINEERS, TANK, CAR, BLOCKED] = [0, 1, 4, 5];
const TANK_SITE: Point = [148, 128];
const ENEMY: Point = [139, 160];

async function field(page: Page, ticks: number): Promise<string[]> {
  const problems = await openAt(page, "make-way", ticks);
  await page.evaluate(() => {
    window.rts?.select([0]);
    window.rts?.camera({ x: 134, z: 152, distance: 88, heading: 0 });
  });
  await page.waitForTimeout(700);
  return problems;
}

test("a plan says who is in the way, and whether they will move", async ({ page }, info) => {
  const problems = await field(page, 1);
  const words = page.locator("#work");
  const fits = () => page.evaluate(() => window.rts?.site()?.fits);

  await placeBunker(page);
  await hover(page, TANK_SITE);
  await expect(words).toHaveText("A tank is in the way and will move");
  expect(await fits()).toBe(true);
  await page.screenshot({ path: info.outputPath("tank-will-move.png") });
  await hover(page, ENEMY);
  await expect(words).toHaveText("An enemy scout car is in the way");
  expect(await fits()).toBe(false);
  await page.screenshot({ path: info.outputPath("enemy-in-the-way.png") });
  await hover(page, [128, 145]);
  await expect(words).toHaveText("Press here, and drag to where it faces");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // The same along a line: a scout car of ours, and then the one of the enemy.
  const bubble = page.locator("#trench");
  for (const [from, to, text, file] of [
    [[108, 128], [128, 128], /^20 m to dig, a scout car is in the way and will move,/, "line"],
    [[139, 150], [139, 170], /^1\d m to dig, \d+ m blocked, an enemy scout car is in/, "cut"],
  ] as const) {
    await page.keyboard.press("t");
    for (const at of [from, to]) {
      await hover(page, at);
      await page.mouse.down();
      await page.mouse.up();
    }
    await expect(bubble).toContainText(text);
    await page.screenshot({ path: info.outputPath(`${file}.png`) });
    await page.keyboard.press("t");
  }
  expect(problems).toEqual([]);
});

test("work waits until everyone has left, and says for whom", async ({ page }, info) => {
  const problems = await field(page, 105);
  await expect(doing(page)).toHaveText("Waiting for a tank to move");
  await page.screenshot({ path: info.outputPath("waiting.png") });

  await runTo(page, 500);
  await expect(doing(page)).toHaveText(/^Building a bunker, [1-9]\d*%$/);
  expect(await away(page, TANK, TANK_SITE)).toBeGreaterThan(4.5);
  expect(await away(page, CAR, [118, 128])).toBeGreaterThan(4);

  // Those at the other bunker help with the trench until it is done. Then
  // there is nothing left to do while an enemy is there.
  await select(page, BLOCKED);
  await expect(doing(page)).toHaveText(/^Digging another trench, [1-9]\d*%$/);
  await runTo(page, 800);
  await expect(doing(page)).toHaveText("An enemy scout car is in the way");
  expect((await structures(page))[1]).toMatchObject({ health: 0, obstacle: { why: "enemy" } });
  await expect(page.locator("#sites .held")).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("blocked.png") });

  await runTo(page, 1_150);
  await expect(doing(page)).toHaveText(/^Building a bunker, [1-9]\d*%$/);
  await expect(page.locator("#sites .held")).toHaveCount(0);

  await runTo(page, 2_300);
  expect(await structures(page)).toMatchObject([{ finished: true }, { finished: true }]);
  expect(await page.evaluate(() => window.rts?.trenches())).toEqual([]);
  await select(page, ENGINEERS);
  await page.screenshot({ path: info.outputPath("done.png") });
  expect(problems).toEqual([]);
});
