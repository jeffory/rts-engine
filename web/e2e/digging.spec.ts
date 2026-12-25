import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

type Point = readonly [x: number, z: number];

/** Where a point on the ground is on the page. */
async function onPage(page: Page, [x, z]: Point): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  return at;
}

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const height = (page: Page, [x, z]: Point) =>
  page.evaluate(([x, z]) => window.rts?.heightAt(x, z) ?? 0, [x, z] as const);
const plans = (page: Page) => page.evaluate(() => window.rts?.trenches() ?? []);
const planning = (page: Page) => page.evaluate(() => window.rts?.planning() ?? false);

/** The sandbox with one squad of engineers selected. */
async function engineers(page: Page): Promise<{ unit: number; problems: string[] }> {
  const problems = await openAt(page, "sandbox", 1);
  const unit = await page.evaluate(() => {
    const rts = window.rts;
    const unit = rts?.state().entities.find((e) => e.kind === "engineer_squad")?.unit ?? -1;
    rts?.select([unit]);
    rts?.camera({ x: 100, z: 176, distance: 42, heading: 0 });
    return unit;
  });
  await page.waitForTimeout(700);
  return { unit, problems };
}

/** Drags with the trench tool, which must be in use. */
async function drag(page: Page, from: Point, to: Point): Promise<void> {
  const [start, end] = [await onPage(page, from), await onPage(page, to)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}

const FROM: Point = [97, 173];
const TO: Point = [107, 180];
const MIDDLE: Point = [102, 176.5];

test("a dragged line is previewed, confirmed and dug", async ({ page }, info) => {
  const { problems } = await engineers(page);
  const before = await height(page, MIDDLE);
  await page.getByRole("button", { name: "Dig a trench" }).click();
  await drag(page, FROM, TO);
  await expect(page.locator("#trench")).toContainText("12 m to dig");
  // Nothing has been ordered yet.
  await step(page, 5);
  expect(await plans(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath("preview.png") });

  await page.keyboard.press("Enter");
  await expect(page.locator("#trench")).toBeHidden();
  expect(await planning(page)).toBe(false);
  // Long before the first sections are finished, and everyone is at work.
  await step(page, 90);
  const sections = (await plans(page))[0]?.sections ?? [];
  expect(sections).toHaveLength(12);
  expect(sections.some(({ left }) => left > 0 && left < 1.6)).toBe(true);
  await page.screenshot({ path: info.outputPath("half-dug.png") });

  await step(page, 700);
  expect(await plans(page)).toEqual([]);
  expect(before - (await height(page, MIDDLE))).toBeGreaterThan(1.4);
  await page.screenshot({ path: info.outputPath("dug.png") });
  expect(problems).toEqual([]);
});

test("what cannot be dug is marked in the preview", async ({ page }, info) => {
  const { problems } = await engineers(page);
  await page.evaluate(() => window.rts?.camera({ x: 97, z: 152, distance: 45 }));
  await page.waitForTimeout(700);
  await page.keyboard.press("KeyT");
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(1200, 520, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator("#trench")).toContainText(/\d+ m to dig, \d+ m blocked/);
  await page.screenshot({ path: info.outputPath("blocked.png") });
  expect(problems).toEqual([]);
});

test("work can be interrupted, taken up again and abandoned", async ({ page }) => {
  const { unit } = await engineers(page);
  const dug = async () => {
    const sections = (await plans(page))[0]?.sections ?? [];
    return sections.reduce((sum, { left }) => sum + 1.6 - left, 0);
  };
  await page.keyboard.press("KeyT");
  await drag(page, FROM, TO);
  await page.keyboard.press("Enter");
  await step(page, 150);
  const first = await dug();
  expect(first).toBeGreaterThan(0.5);

  await page.keyboard.press("KeyX");
  await step(page, 100);
  const stopped = await dug();
  await step(page, 100);
  expect(await dug()).toBe(stopped);

  // A right-click on what is left of the plan.
  const open = (await plans(page))[0]?.sections.find(({ state }) => state === "open");
  const at = await onPage(page, [open?.x ?? 0, open?.z ?? 0]);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await step(page, 100);
  expect(await dug()).toBeGreaterThan(stopped + 0.5);
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([unit]);

  const left = (await plans(page))[0]?.sections.findLast(({ state }) => state === "open");
  const there = await onPage(page, [left?.x ?? 0, left?.z ?? 0]);
  await page.mouse.move(there.x, there.y);
  await page.keyboard.press("Delete");
  await step(page, 2);
  expect(await plans(page)).toEqual([]);
});

test("cancelling the tool gives no order and keeps the selection", async ({ page }) => {
  const { unit } = await engineers(page);
  const route = () =>
    page.evaluate(async (unit) => (await window.rts?.routes([unit]))?.[0]?.points ?? [], unit);
  for (const cancel of ["Escape", "right-click"]) {
    await page.keyboard.press("KeyT");
    await drag(page, FROM, TO);
    await expect(page.locator("#trench")).toBeVisible();
    if (cancel === "Escape") await page.keyboard.press("Escape");
    else await page.mouse.click(500, 300, { button: "right" });
    await expect(page.locator("#trench")).toBeHidden();
    expect(await planning(page), cancel).toBe(false);
    await step(page, 3);
    expect(await route(), cancel).toEqual([]);
    expect(await plans(page), cancel).toEqual([]);
    expect(await page.evaluate(() => window.rts?.selected()), cancel).toEqual([unit]);
  }
});

test("units that cannot dig get no trench tool", async ({ page }) => {
  await engineers(page);
  await page.evaluate(() => {
    const rifles = window.rts?.state().entities.find((e) => e.kind === "rifle_squad");
    window.rts?.select([rifles?.unit ?? -1]);
  });
  await expect(page.locator("#selection ul")).toHaveText("1 Rifle squad");
  await expect(page.getByRole("button", { name: "Dig a trench" })).toBeHidden();
  await page.keyboard.press("KeyT");
  expect(await planning(page)).toBe(false);
});

test("a vehicle on its way turns aside when a trench closes the gap", async ({ page }, info) => {
  const problems = await openAt(page, "digging", 220);
  /** How far east the way ahead goes. The gap being closed is at 80 m. */
  const east = () =>
    page.evaluate(async () => {
      const [route] = (await window.rts?.routes([0])) ?? [];
      return Math.max(...(route?.points ?? []).map(([x]) => x));
    });
  expect(await east()).toBeLessThan(85);
  await step(page, 80);
  expect(await east()).toBeGreaterThan(180);
  await page.evaluate(() => {
    window.rts?.show("routes", true);
    window.rts?.camera({ x: 135, z: 112, distance: 135, heading: 0 });
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: info.outputPath("rerouted.png") });
  expect(problems).toEqual([]);
});
