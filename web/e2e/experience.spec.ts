import { expect, type Page, test } from "@playwright/test";
import { openAt, season } from "./battle.ts";

const POST = { x: 64, z: 86 };
const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const look = (page: Page, at: { x: number; z: number }) =>
  page.evaluate((at) => window.rts?.camera({ ...at, distance: 60, heading: 0 }), at);
const select = (page: Page, units: readonly number[]) =>
  page.evaluate(async (units) => {
    window.rts?.select([...units]);
    await window.rts?.rendered();
  }, units);
/** The levels on show beside the bars, by unit. */
const levels = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(window.rts?.bars().map(({ unit, level }) => [unit, level]) ?? []),
  );
const word = (page: Page) => page.locator(".level-word");
const line = (page: Page) => page.locator("#alerts button").filter({ hasText: "Veterans now" });

/** Our squad and our tank hold a post, and a pack comes for them. */
const [SQUAD, TANK] = [0, 1];

test("a unit that gets better says so, and shows it from then on", async ({ page }, info) => {
  await season(page, "skirmish", 43);
  const problems = await openAt(page, "skirmish", 120);
  await look(page, POST);
  await select(page, [SQUAD]);
  expect(await levels(page)).toEqual({ [SQUAD]: 0 });
  await expect(page.locator("#selection .rank-line")).toBeHidden();
  await expect(async () => {
    await step(page, 5);
    await expect(word(page).first()).toBeVisible({ timeout: 100 });
  }).toPass();
  await expect(word(page).first()).toHaveText("Experienced");
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("word.png") });
  await step(page, 60);
  await expect(page.locator("#selection .rank-line")).toContainText("Experienced");
  await expect(page.locator("#selection .gains")).toHaveText("Hits more often");
  expect(await levels(page)).toEqual({ [SQUAD]: 1 });
  await expect(word(page)).toHaveCount(0, { timeout: 6000 });
  await page.screenshot({ path: info.outputPath("single.png") });

  await select(page, [SQUAD, TANK]);
  const portrait = page.locator("#selection .line button").filter({ hasText: "Rifle" });
  await expect(portrait.locator(".stripes i")).toHaveCount(1);
  await expect(portrait).toHaveAccessibleName(/Experienced: hits more often/);
  await page.keyboard.press("Shift+Digit1");
  await expect(page.locator(".rung").first().locator(".stripes i")).not.toHaveCount(0);
  await page.screenshot({ path: info.outputPath("several.png") });
  expect(problems).toEqual([]);
});

test("a new veteran off the screen is told in a line that leads there", async ({ page }, info) => {
  await season(page, "skirmish", 118);
  const problems = await openAt(page, "skirmish", 120);
  await look(page, { x: 20, z: 20 });
  await expect(async () => {
    await step(page, 10);
    await expect(line(page)).toHaveCount(1, { timeout: 100 });
  }).toPass();
  await expect(line(page)).toContainText(/1 (rifle squad|tank)/);
  await expect(word(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("line.png") });
  await line(page).click();
  const away = () =>
    page.evaluate(({ x, z }) => {
      const pose = window.rts?.camera({}) ?? { x: 0, z: 0 };
      return Math.hypot(pose.x - x, pose.z - z);
    }, POST);
  await expect.poll(away).toBeLessThan(15);
  expect(problems).toEqual([]);
});

test("nothing is said of those who begin like that, and enemies show it with their health", async ({
  page,
}, info) => {
  await season(page, "even-fight", 130);
  const problems = await openAt(page, "even-fight", 40, { fog: false });
  await look(page, { x: 128, z: 130 });
  await expect(word(page)).toHaveCount(0);
  await expect(line(page)).toHaveCount(0);
  await page.mouse.move(300, 20);
  await expect.poll(() => levels(page)).toEqual({});
  await page.keyboard.down("KeyH");
  await expect.poll(() => levels(page)).toEqual({ 0: 2, 1: 2 });
  await page.screenshot({ path: info.outputPath("both-sides.png") });
  await page.keyboard.up("KeyH");
  expect(problems).toEqual([]);
});

test("the card of a unit says how it gets better", async ({ page }, info) => {
  const problems = await openAt(page, "skirmish", 1);
  await select(page, [SQUAD, TANK]);
  const portrait = page.locator("#selection .line button").filter({ hasText: "Rifle" });
  const box = await portrait.boundingBox();
  await page.mouse.move((box?.x ?? 0) + 40, (box?.y ?? 0) + 60, { steps: 4 });
  const card = page.locator("#card");
  await expect(card).toContainText(
    "Hits more often after 45 s in fights, and much more often after 2 min",
  );
  await page.screenshot({ path: info.outputPath("card.png") });
  expect(problems).toEqual([]);
});
