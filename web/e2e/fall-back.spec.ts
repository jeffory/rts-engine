import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const rendered = (page: Page) => page.evaluate(() => window.rts?.rendered());
const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
/** Units of ours of a kind, and where the middle of each is. */
const ours = (page: Page, kind: string) =>
  page.evaluate((kind) => {
    const units = new Map<number, { unit: number; x: number; z: number; count: number }>();
    for (const { unit = 0, owner, kind: is, companion, x = 0, z = 0 } of window.rts?.state()
      .entities ?? []) {
      if (owner !== 0 || is !== kind || companion) continue;
      const all = units.get(unit) ?? { unit, x: 0, z: 0, count: 0 };
      units.set(unit, { unit, x: all.x + x, z: all.z + z, count: all.count + 1 });
    }
    return [...units.values()].map(({ unit, x, z, count }) => ({
      unit,
      x: x / count,
      z: z / count,
    }));
  }, kind);
const fallBack = (page: Page) => page.evaluate(() => window.rts?.fallBack());
const select = (page: Page, units: number[]) =>
  page.evaluate(async (units) => {
    window.rts?.select(units);
    await window.rts?.rendered();
  }, units);

test("Y sends a squad to its edge of the map, with a sign above it and a ring there", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 20);
  const [squad] = await ours(page, "rifle_squad");
  if (!squad) throw new Error("there is no squad");
  await select(page, [squad.unit]);
  await expect.poll(async () => (await fallBack(page))?.refuge?.radius).toBe(16);
  expect((await fallBack(page))?.rings).toEqual([]);
  await page.keyboard.press("KeyY");
  await step(page, 60);
  const doing = page.locator("#selection .doing");
  await expect(doing).toHaveText("Falling back");
  await expect(page.locator(".squad-sign")).toHaveCount(1);
  const { refuge, signs = [], rings = [] } = (await fallBack(page)) ?? {};
  expect(signs).toMatchObject([{ unit: squad.unit, picture: "back" }]);
  expect(rings).toMatchObject([{ x: refuge?.x, z: refuge?.z }]);
  const [now] = await ours(page, "rifle_squad");
  expect((now?.z ?? 0) - squad.z).toBeGreaterThan(8);
  await page.evaluate(
    ({ x, z }) => window.rts?.camera({ x, z, distance: 50, heading: 0 }),
    now ?? squad,
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("falls-back.png") });

  // Any other order ends it.
  await page.keyboard.press("KeyX");
  await step(page, 3);
  await expect(page.locator(".squad-sign")).toHaveCount(0);
  await expect(doing).not.toHaveText("Falling back");
  expect(problems).toEqual([]);
});

test("the button does the same, and shows where to before that", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 20);
  const [squad] = await ours(page, "rifle_squad");
  await select(page, [squad?.unit ?? 0]);
  const button = page.getByRole("button", { name: "Fall back" });
  await button.hover();
  await expect.poll(async () => (await fallBack(page))?.rings.length).toBe(1);
  await page.mouse.move(800, 300);
  await expect.poll(async () => (await fallBack(page))?.rings.length).toBe(0);
  await button.click();
  await step(page, 5);
  await expect(page.locator("#selection .doing")).toHaveText("Falling back");
  expect(problems).toEqual([]);
});

test("Shift and Y lets the player choose where to, and twice goes back to the edge", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 20);
  const [squad] = await ours(page, "rifle_squad");
  if (!squad) throw new Error("there is no squad");
  await page.evaluate(({ x, z }) => window.rts?.camera({ x, z, distance: 60, heading: 0 }), squad);
  await rendered(page);
  const button = page.getByRole("button", { name: "Fall back" });
  await select(page, [squad.unit]);
  await expect.poll(async () => (await fallBack(page))?.refuge?.chosen).toBe(false);
  await page.keyboard.press("Shift+KeyY");
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(700, 500);
  const sign = page.locator("#sign");
  await expect(sign).toHaveText("Fall back to here");
  await expect.poll(async () => (await fallBack(page))?.rings.length).toBe(1);
  await page.screenshot({ path: info.outputPath("choosing.png") });
  const at = await page.evaluate(() => window.rts?.groundAt(700, 500));
  await page.mouse.click(700, 500);
  await step(page, 2);
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await expect.poll(async () => (await fallBack(page))?.refuge?.chosen).toBe(true);
  const { refuge } = (await fallBack(page)) ?? {};
  expect(Math.hypot((refuge?.x ?? 0) - (at?.x ?? 0), (refuge?.z ?? 0) - (at?.z ?? 0))).toBeLessThan(
    3,
  );
  // The click has selected nobody else.
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([squad.unit]);
  // It stays marked for a moment.
  await expect.poll(async () => (await fallBack(page))?.words).toEqual(["Fall-back point"]);

  await page.keyboard.press("Shift+KeyY");
  await page.mouse.move(720, 520);
  await expect(sign).toContainText("Shift+Y: to the edge again");
  await page.keyboard.press("Escape");
  await expect(button).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Shift+KeyY");
  await page.keyboard.press("Shift+KeyY");
  await step(page, 2);
  await expect.poll(async () => (await fallBack(page))?.refuge?.chosen).toBe(false);
  await expect(button).toHaveAttribute("aria-pressed", "false");
  expect(problems).toEqual([]);
});
