import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

/** Who there is in the scenario `signs`, on our side of the ridge. */
const RIFLES = 0;
const ENGINEERS = 1;
const TANK = 3;

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const select = (page: Page, ...units: number[]) =>
  page.evaluate((units) => window.rts?.select(units), units);
const sign = (page: Page) => page.locator("#sign");
const doing = (page: Page) => page.locator(".doing");
const button = (page: Page, name: "Patrol" | "Guard") => page.locator(".order", { hasText: name });
const stops = (page: Page) => page.evaluate(() => window.rts?.patrolStops());
const guarded = (page: Page) => page.evaluate(() => Object.keys(window.rts?.guarded() ?? {}));

async function battlefield(page: Page): Promise<string[]> {
  const problems = await openAt(page, "signs", 380);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 146, distance: 95, heading: 0 }));
  await cameraStill(page);
  return problems;
}

/** The middle of a unit on the page. */
const placeOf = (page: Page, unit: number) =>
  page.evaluate((unit) => {
    const all = window.rts?.bodies().filter((body) => body.unit === unit) ?? [];
    const mean = (of: (body: (typeof all)[number]) => number) =>
      all.reduce((sum, body) => sum + of(body), 0) / all.length;
    return { x: mean(({ x }) => x), y: mean(({ y }) => y) };
  }, unit);

async function pointAt(page: Page, x: number, z: number): Promise<void> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  await page.mouse.move(at.x, at.y);
}

async function click(page: Page): Promise<void> {
  await page.mouse.down();
  await page.mouse.up();
}

/** Every order given so far, oldest first. */
async function orders(page: Page): Promise<Record<string, unknown>[]> {
  await step(page, 1);
  const replay = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}");
  return replay.commands.map(({ action }: { action: Record<string, unknown> }) => action);
}

/** How far the middle of a unit is from a place on the ground, in pixels. */
async function away(page: Page, unit: number, x: number, z: number): Promise<number> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  const now = await placeOf(page, unit);
  return Math.hypot(now.x - (at?.x ?? 0), now.y - (at?.y ?? 0));
}

test("a patrol goes back and forth until it is stopped, and shows between where", async ({
  page,
}) => {
  const problems = await battlefield(page);
  const before = (await orders(page)).length;
  await select(page, RIFLES);
  const start = await away(page, RIFLES, 118, 150);
  expect(start).toBeGreaterThan(100);
  await page.keyboard.press("j");
  await expect(button(page, "Patrol")).toHaveAttribute("aria-pressed", "true");
  await pointAt(page, 118, 150);
  await expect(sign(page)).toHaveAttribute("data-says", "patrol");
  await click(page);
  await expect(button(page, "Patrol")).toHaveAttribute("aria-pressed", "false");
  const given = (await orders(page)).slice(before);
  // What an order does not say is not in it.
  expect(given).toEqual([{ patrol: { units: [RIFLES], to_cm: [11_800, 15_000], queue: false } }]);
  await expect(doing(page)).toHaveText("Patrolling");
  await expect.poll(() => stops(page)).toBe(2);

  // There and back, again and again. Those who are back look for cover near by.
  const gets = async (there: boolean) => {
    for (let i = 0; i < 40; i++) {
      const far = await away(page, RIFLES, 118, 150);
      if (there ? far < 40 : far > start - 40) return true;
      await step(page, 20);
    }
    return false;
  };
  for (const there of [true, false, true, false]) expect(await gets(there)).toBe(true);

  await page.keyboard.press("x");
  await step(page, 2);
  await expect.poll(() => stops(page)).toBe(0);
  await expect(doing(page)).not.toHaveText("Patrolling");
  expect(problems).toEqual([]);
});

test("with Shift a patrol has more points, and the button does what the key does", async ({
  page,
}) => {
  await battlefield(page);
  const before = (await orders(page)).length;
  await select(page, RIFLES, TANK);
  await button(page, "Patrol").click();
  await page.keyboard.down("Shift");
  for (const [x, z] of [
    [112, 152],
    [130, 160],
  ] as const) {
    await pointAt(page, x, z);
    await click(page);
  }
  await page.keyboard.up("Shift");
  await page.keyboard.press("Escape");
  await expect(button(page, "Patrol")).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("n");
  await expect(button(page, "Guard")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(button(page, "Guard")).toHaveAttribute("aria-pressed", "false");
  // One thing after the other: neither the menu came, nor is anybody let go.
  await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([RIFLES, TANK]);
  const units = [RIFLES, TANK];
  expect((await orders(page)).slice(before)).toMatchObject([
    { patrol: { units, queue: true, together: true } },
    { patrol: { units, queue: true, together: true } },
  ]);
  // Three points for each of the two.
  await expect.poll(() => stops(page)).toBe(6);
});

test("a squad guards a tank, goes along with it and says so", async ({ page }) => {
  const problems = await battlefield(page);
  const before = (await orders(page)).length;
  await select(page, RIFLES);
  await page.keyboard.press("n");
  await expect(button(page, "Guard")).toHaveAttribute("aria-pressed", "true");

  // Where nobody is, it says what to do, and goes on waiting.
  await pointAt(page, 100, 146);
  await expect(sign(page)).toHaveText("Click on another unit of yours");
  await click(page);
  expect((await orders(page)).slice(before)).toEqual([]);
  await expect(button(page, "Guard")).toHaveAttribute("aria-pressed", "true");
  // Nobody guards himself.
  const own = await placeOf(page, RIFLES);
  await page.mouse.move(own.x, own.y);
  await expect(sign(page)).toHaveAttribute("data-says", "no-way");

  const tank = await placeOf(page, TANK);
  await page.mouse.move(tank.x, tank.y);
  await expect(sign(page)).toHaveAttribute("data-says", "guard");
  await expect(sign(page)).toHaveText("Tank");
  await click(page);
  await expect(button(page, "Guard")).toHaveAttribute("aria-pressed", "false");
  expect((await orders(page)).slice(before)).toEqual([
    { guard: { units: [RIFLES], target: TANK, queue: false } },
  ]);
  await expect(doing(page)).toHaveText("Guarding a tank");
  await expect.poll(() => guarded(page)).toEqual([String(TANK)]);

  await page.evaluate(
    (unit) => window.rts?.command(0, { move: { units: [unit], to_cm: [11_200, 15_800] } }),
    TANK,
  );
  await step(page, 600);
  const gap = async () => {
    const [squad, tank] = [await placeOf(page, RIFLES), await placeOf(page, TANK)];
    return Math.hypot(squad.x - tank.x, squad.y - tank.y);
  };
  expect(await away(page, TANK, 112, 158)).toBeLessThan(40);
  expect(await gap()).toBeLessThan(120);

  await page.keyboard.press("x");
  await step(page, 2);
  await expect.poll(() => guarded(page)).toEqual([]);
  await expect(doing(page)).toHaveText("Waiting for orders");
  expect(problems).toEqual([]);
});

test("others can guard somebody who is on patrol", async ({ page }) => {
  await battlefield(page);
  await page.evaluate(
    ([tank, engineers]) => {
      window.rts?.command(0, { patrol: { units: [tank], to_cm: [11_200, 15_800] } });
      window.rts?.command(0, { guard: { units: [engineers], target: tank } });
    },
    [TANK, ENGINEERS] as const,
  );
  await select(page, ENGINEERS);
  for (let i = 0; i < 6; i++) {
    await step(page, 150);
    const [squad, tank] = [await placeOf(page, ENGINEERS), await placeOf(page, TANK)];
    if (i > 0) expect(Math.hypot(squad.x - tank.x, squad.y - tank.y)).toBeLessThan(260);
  }
  await expect(doing(page)).toHaveText("Guarding a tank");
});
