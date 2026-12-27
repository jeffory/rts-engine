import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

const SQUADS = [0, 1];
/** The trench is this far south, and wide. */
const TRENCH = { z: 128, half: 2 };

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const select = (page: Page, units: number[]) =>
  page.evaluate(async (units) => {
    window.rts?.select(units);
    await window.rts?.rendered();
  }, units);
const signs = (page: Page) => page.evaluate(() => window.rts?.fallBack().signs);
const people = (page: Page, unit: number) =>
  page.evaluate(
    (unit) => (window.rts?.state().entities ?? []).filter((one) => one.unit === unit),
    unit,
  );

/** On until the squads run at the trench. */
async function charging(page: Page): Promise<void> {
  for (let i = 0; i < 60 && (await signs(page))?.length !== SQUADS.length; i++) await step(page, 5);
  expect(await signs(page)).toEqual(SQUADS.map((unit) => ({ unit, picture: "charge", words: "" })));
}

test("squads charge into a trench once a gun keeps it down, with a sign above them", async ({
  page,
}, info) => {
  const problems = await openAt(page, "trench-charged", 150);
  await select(page, [0]);
  const doing = page.locator("#selection .doing");
  await charging(page);
  await expect(doing).toHaveText("Charging a trench");
  await expect(page.locator(".squad-sign")).toHaveCount(2);
  const offCentre = await page.evaluate(() => {
    const middle = (selector: string) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return box ? box.x + box.width / 2 : Number.NaN;
    };
    return Math.abs(middle(".squad-sign > span") - middle(".squad-sign .icon"));
  });
  expect(offCentre, "the picture is in the middle of its sign").toBeLessThan(1);
  const programs = await page.evaluate(() => window.rts?.cost().programs);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 108, distance: 52, heading: 0 }));
  await step(page, 120);
  await cameraStill(page);
  await page.screenshot({ path: info.outputPath("charges.png") });

  for (let i = 0; i < 40 && (await signs(page))?.length; i++) await step(page, 10);
  await expect(page.locator(".squad-sign")).toHaveCount(0);
  await expect(doing).not.toHaveText("Charging a trench");
  for (const unit of SQUADS) {
    const all = await people(page, unit);
    const inside = all.filter(({ z = 0 }) => Math.abs(z - TRENCH.z) < TRENCH.half);
    expect(inside.length).toBeGreaterThan(all.length / 2);
  }
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 128, distance: 30, heading: 0 }));
  await cameraStill(page);
  await page.screenshot({ path: info.outputPath("inside.png") });
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(programs);
  expect(problems).toEqual([]);
});

test("any order ends a charge at once, for those who get it", async ({ page }) => {
  const problems = await openAt(page, "trench-charged", 150);
  await select(page, [0]);
  await charging(page);
  await page.keyboard.press("KeyX");
  await step(page, 2);
  expect(await signs(page)).toEqual([{ unit: 1, picture: "charge", words: "" }]);
  await expect(page.locator("#selection .doing")).not.toHaveText("Charging a trench");
  expect(problems).toEqual([]);
});

test("the sign beside the mouse says whether an attack will end in a charge", async ({
  page,
}, info) => {
  const problems = await openAt(page, "trench-charged", 150);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 122, distance: 40, heading: 0 }));
  await cameraStill(page);
  const enemy = await page.evaluate(() => window.rts?.bodies().find(({ unit }) => unit === 3));
  if (!enemy) throw new Error("nobody is seen in the trench");
  await select(page, SQUADS);
  await page.mouse.move(enemy.x, enemy.y);
  const sign = page.locator("#sign");
  await expect(sign).toHaveText("Too few to charge");
  await page.screenshot({ path: info.outputPath("too-few.png") });
  // Meanwhile the gun has been set up.
  await charging(page);
  await expect(sign).toHaveText("Will charge");
  await page.screenshot({ path: info.outputPath("will-charge.png") });
  expect(problems).toEqual([]);
});
