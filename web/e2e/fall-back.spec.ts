import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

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
  await expect
    .poll(async () => (await fallBack(page))?.rings)
    .toMatchObject([
      { words: "Fall-back point" },
      { words: "New people come here. 24 can still come" },
    ]);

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

const sizeOf = (page: Page, unit: number) =>
  page.evaluate(
    (unit) => window.rts?.state().entities.filter((one) => one.unit === unit).length ?? 0,
    unit,
  );

test("a group that has lost half of its people should go back, and gets new ones there", async ({
  page,
}, info) => {
  const problems = await openAt(page, "even-fight", 20);
  const [squad] = await ours(page, "rifle_squad");
  if (!squad) throw new Error("there is no squad");
  await select(page, [squad.unit]);
  await page.keyboard.press("Shift+Digit1");
  const rung = page.locator(".rungs > *").first();
  await expect(rung).not.toHaveClass(/should-go/);
  while ((await sizeOf(page, squad.unit)) > 4) await step(page, 5);
  const left = await sizeOf(page, squad.unit);
  await expect(rung).toHaveClass(/should-go/);
  await expect(rung.locator(".weak")).toBeVisible();
  // The line of a group that was just saved is gone after a while.
  await expect(rung).not.toHaveClass(/fresh/);
  await page.screenshot({ path: info.outputPath("should-go.png") });
  await page.keyboard.press("KeyY");
  await step(page, 5);
  await expect(rung).not.toHaveClass(/should-go/);

  await page.evaluate(() => window.rts?.camera({ x: 124, z: 26, distance: 50, heading: 0 }));
  const doing = page.locator("#selection .doing");
  await expect
    .poll(
      async () => {
        await step(page, 40);
        return doing.textContent();
      },
      { timeout: 15_000 },
    )
    .toMatch(/^Next soldier in \d s$/);
  const sign = page.locator(".squad-sign");
  await expect(sign).toHaveText(`${left} of 8`);
  await expect(page.locator("#selection .scale .coming")).toHaveCount(1);
  await expect(page.locator(".place-words").first()).toHaveText(
    "Fall-back point. 24 can still come",
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("joins.png") });
  await step(page, 160);
  await expect(sign).toHaveText(`${left + 1} of 8`);
  await expect(page.locator("#selection .count")).toHaveText(
    new RegExp(`^${left + 1} of 8 soldiers`),
  );
  await page.screenshot({ path: info.outputPath("joined.png") });
  await step(page, 160 * (7 - left) + 40);
  expect(await sizeOf(page, squad.unit)).toBe(8);
  await expect(sign).toHaveCount(0);
  await expect.poll(async () => (await fallBack(page))?.refuge?.left).toBe(24 - 8 + left);
  expect(problems).toEqual([]);
});

test("a right-click on a damaged vehicle has engineers repair it, and the hammer says so", async ({
  page,
}, info) => {
  // Until then the engineers have other things to do.
  const problems = await openAt(page, "signs", 380);
  const [tank] = await ours(page, "heavy_vehicle");
  const [crew] = await ours(page, "engineer_squad");
  if (!tank || !crew) throw new Error("somebody is missing");
  const health = () =>
    page.evaluate(
      (tank) => window.rts?.state().entities.find(({ unit }) => unit === tank)?.health ?? 0,
      tank.unit,
    );
  await page.evaluate(() => window.rts?.camera({ x: 134, z: 163, distance: 50, heading: 0 }));
  await cameraStill(page);
  await select(page, [crew.unit]);
  const pointAtTank = async () => {
    const at = await page.evaluate(
      (tank) => window.rts?.bodies().find(({ unit }) => unit === tank),
      tank.unit,
    );
    await page.mouse.move(at?.x ?? 0, at?.y ?? 0);
  };
  const sign = page.locator("#sign");
  const hint = page.locator("#work");
  await pointAtTank();
  await expect(sign).toHaveAttribute("data-says", "move");

  // It wins, but not without a scratch.
  await page.evaluate(() =>
    window.rts?.command(1, { spawn: { kind: "light_vehicle", at_cm: [14900, 17900] } }),
  );
  const enemies = () =>
    page.evaluate(
      () =>
        window.rts?.state().entities.filter(({ owner, z = 0 }) => owner === 1 && z > 140).length,
    );
  await step(page, 20);
  for (let i = 0; i < 40 && (await enemies()) !== 0; i++) await step(page, 20);
  const left = await health();
  expect(left).toBeLessThan(90);
  await pointAtTank();
  await expect(hint).toHaveText(`Repair ${left}%`);
  await expect(sign).toBeHidden();
  await page.screenshot({ path: info.outputPath("repair-offered.png") });

  const { x, y } = await page.evaluate(
    (tank) => window.rts?.bodies().find(({ unit }) => unit === tank) ?? { x: 0, y: 0 },
    tank.unit,
  );
  await page.mouse.click(x, y, { button: "right" });
  const doing = page.locator("#selection .doing");
  await step(page, 200);
  await expect(doing).toHaveText(/^Repairing a tank, \d+%$/);
  expect(await health()).toBeGreaterThan(left);
  // Half a minute at most for what is missing.
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("repairs.png") });
  await step(page, 600);
  expect(await health()).toBe(100);
  await expect(doing).not.toContainText("Repairing");
  await pointAtTank();
  await expect(sign).toHaveAttribute("data-says", "move");
  expect(problems).toEqual([]);
});
