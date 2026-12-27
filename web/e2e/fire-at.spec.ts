import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

/** Who there is in the scenario `signs`, with a ridge between both sides. */
const RIFLES = 0;
const ENEMIES = 4;
const MORTAR = 2;
const TANK = 3;

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const select = (page: Page, ...units: number[]) =>
  page.evaluate((units) => window.rts?.select(units), units);
const sign = (page: Page) => page.locator("#sign");
const button = (page: Page) => page.getByRole("button", { name: "Fire at a place" });
const fired = (page: Page) => page.evaluate(() => window.rts?.fire());

async function battlefield(
  page: Page,
  { scenario = "signs", ticks = 380, fog = true } = {},
): Promise<string[]> {
  const problems = await openAt(page, scenario, ticks, { fog });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 136, distance: 105, heading: 0 }));
  await cameraStill(page);
  return problems;
}

async function pointAt(page: Page, x: number, z: number): Promise<void> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  await page.mouse.move(at.x, at.y);
}

/** Every order to fire at a place so far. One comes only after the simulation was asked. */
async function orders(page: Page): Promise<Record<string, unknown>[]> {
  await step(page, 1);
  const replay = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}");
  return replay.commands.flatMap(
    ({ action }: { action: Record<string, unknown> }) => action.fire_at ?? [],
  );
}

test("a mortar fires at a place behind a ridge until it is stopped", async ({ page }) => {
  // This is about where the shells land. With fog nobody would see the craters.
  const problems = await battlefield(page, { fog: false });
  const height = () =>
    page.evaluate(() => {
      const near = [-3, -2, -1, 0, 1, 2, 3];
      const all = near.flatMap((x) => near.map((z) => window.rts?.heightAt(118 + x, 92 + z) ?? 0));
      return Math.min(...all);
    });
  const before = await height();
  await select(page, MORTAR);
  await expect(button(page)).toBeVisible();
  await page.keyboard.press("z");
  await expect(button(page)).toHaveAttribute("aria-pressed", "true");
  await pointAt(page, 118, 92);
  await expect(sign(page)).toHaveAttribute("data-says", "fire-at");
  await expect(sign(page)).toHaveText("");
  // As far as the shells scatter, and as far as they do harm beyond that.
  await expect
    .poll(async () => (await fired(page))?.aimed)
    .toEqual([
      {
        x: expect.closeTo(118, 0),
        z: expect.closeTo(92, 0),
        spread: expect.closeTo(3.4, 0),
        danger: expect.closeTo(7.6, 0),
        mood: "aimed",
      },
    ]);
  const ranges = await page.evaluate(() => window.rts?.ranges());
  expect(ranges).toMatchObject({ onGround: true, now: 1, verdict: { reached: true, words: "" } });

  await page.mouse.down();
  await page.mouse.up();
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  const [order, ...others] = await orders(page);
  expect(others).toEqual([]);
  expect(order).toMatchObject({ units: [MORTAR] });
  expect(await fired(page)).toMatchObject({ aimed: [] });
  await expect.poll(async () => (await fired(page))?.ordered).toMatchObject([{ mood: "fires" }]);
  await step(page, 400);
  await expect(page.locator(".doing")).toHaveText("Firing at a place");
  expect(await height(), "there are craters").toBeLessThan(before - 0.2);

  await page.keyboard.press("x");
  await step(page, 2);
  await expect.poll(async () => (await fired(page))?.ordered).toEqual([]);
  await expect(page.locator(".doing")).not.toHaveText("Firing at a place");
  expect(problems).toEqual([]);
});

test("too close and too far are said before the click, and it does nothing there", async ({
  page,
}) => {
  await battlefield(page);
  await select(page, MORTAR);
  await button(page).click();
  await pointAt(page, 134, 154);
  await expect(sign(page)).toHaveText("Too close");
  await expect(sign(page)).toHaveAttribute("data-says", "no-way");
  await expect.poll(async () => (await fired(page))?.aimed).toMatchObject([{ mood: "cannot" }]);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await orders(page)).toEqual([]);
  await expect(button(page), "the tool stays").toHaveAttribute("aria-pressed", "true");

  await page.evaluate(() => window.rts?.camera({ x: 60, z: 96, distance: 80, heading: 0 }));
  await cameraStill(page);
  await pointAt(page, 50, 92);
  await expect(sign(page)).toHaveText("Too far");
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await orders(page)).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  expect((await fired(page))?.aimed).toEqual([]);
});

test("the button is there only for those who can, and no other one moves", async ({ page }) => {
  await battlefield(page);
  const grenade = page.getByRole("button", { name: "Throw a grenade" });
  // Of the last two only one has a place at any time. It is the same place.
  const places = () =>
    page.locator(".orders").evaluate((row) => {
      const left = row.getBoundingClientRect().left;
      const all = [...row.children].filter((button) => !(button as HTMLElement).hidden);
      return all.map((button) => button.getBoundingClientRect().left - left);
    });
  await select(page, TANK);
  await expect(button(page)).toBeVisible();
  const before = await places();
  await expect(grenade).toBeHidden();
  await select(page, RIFLES);
  await expect(button(page)).toBeHidden();
  await expect(grenade).toBeVisible();
  expect(await places()).toEqual(before);
  // A machine gun has nothing for that key.
  const gun = await page.evaluate(async () => {
    const at_cm: [number, number] = [11_800, 17_000];
    await window.rts?.command(0, { spawn: { kind: "machine_gun_squad", at_cm } });
    await window.rts?.step(1);
    return Math.max(...(window.rts?.state().entities ?? []).map(({ unit }) => unit ?? -1));
  });
  expect(gun).toBeGreaterThan(ENEMIES);
  await select(page, gun);
  await expect(button(page)).toBeHidden();
  await expect(grenade).toBeHidden();
  expect(await places()).toEqual(before);
  await page.keyboard.press("z");
  await expect(page.locator('.order[aria-pressed="true"]')).toHaveCount(0);
  // With several kinds it is for the one that is picked out.
  await select(page, RIFLES, MORTAR);
  await expect(button(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(button(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(button(page)).toBeHidden();
});

test("it holds its fire while its own side is there, and says why", async ({ page }) => {
  await battlefield(page);
  await select(page, MORTAR);
  await page.keyboard.press("z");
  await pointAt(page, 108, 158);
  await expect(sign(page)).toHaveText("Rifle squad in danger");
  await expect(sign(page)).toHaveAttribute("data-says", "hold-fire");
  await pointAt(page, 108, 140);
  await expect(sign(page)).toHaveText("");
  await page.mouse.down();
  await page.mouse.up();
  await step(page, 60);
  const doing = page.locator(".doing");
  await expect(doing).toHaveText("Firing at a place");

  const send = (z: number) =>
    page.evaluate(
      ([unit, z]) => window.rts?.command(0, { move: { units: [unit], to_cm: [10_800, z * 100] } }),
      [RIFLES, z] as const,
    );
  await send(143);
  await step(page, 100);
  await expect(doing).toHaveText("Holding fire: rifle squad in danger");
  await expect(page.locator(".single [data-plight=held]")).toBeVisible();
  await expect.poll(async () => (await fired(page))?.ordered).toMatchObject([{ mood: "held" }]);
  await send(165);
  await step(page, 140);
  await expect(doing).toHaveText("Firing at a place");
});

test("a tank breaks an empty bunker, whose walls stop its shells", async ({ page }) => {
  await battlefield(page, { scenario: "bunker-emptied", ticks: 5 });
  const [, bunker] = await page.evaluate(() => window.rts?.structures() ?? []);
  if (!bunker) throw new Error("there is no bunker");
  await select(page, 0);
  await page.keyboard.press("z");
  await pointAt(page, bunker.x - 1, bunker.z + 1);
  await expect(sign(page)).toHaveAttribute("data-harm", "well");
  // They land in front of the wall towards the tank.
  await expect
    .poll(async () => (await fired(page))?.aimed)
    .toMatchObject([{ z: expect.closeTo(bunker.z + 3.3, 0), mood: "aimed" }]);
  // The scenario has an order of its own at tick 20.
  await step(page, 20);
  await page.mouse.down();
  await page.mouse.up();
  await expect
    .poll(async () => (await orders(page)).at(-1))
    .toMatchObject({ units: [0], at_cm: [bunker.x * 100, bunker.z * 100] });
  await step(page, 2200);
  await expect
    .poll(() => page.evaluate(() => window.rts?.structures().map(({ id }) => id)))
    .not.toContain(bunker.id);
});

test("with Shift several places are fired at, one after the other", async ({ page }) => {
  await battlefield(page);
  await select(page, MORTAR);
  await page.keyboard.press("z");
  await page.keyboard.down("Shift");
  for (const [x, z] of [
    [108, 98],
    [150, 92],
  ] as const) {
    await pointAt(page, x, z);
    await page.mouse.down();
    await page.mouse.up();
  }
  await page.keyboard.up("Shift");
  await page.keyboard.press("Escape");
  await expect.poll(() => orders(page)).toMatchObject([{ queue: true }, { queue: true }]);
  const moods = async () => (await fired(page))?.ordered.map(({ mood }) => mood);
  await expect.poll(moods).toEqual(["fires", "later"]);
  // Five shells are enough for the first of them.
  await step(page, 700);
  await expect.poll(moods).toEqual(["fires"]);
  const [last] = (await fired(page))?.ordered ?? [];
  expect(last?.x).toBeCloseTo(150, 0);
});

test("a second click on the same place gives no other order and selects nobody", async ({
  page,
}) => {
  await battlefield(page);
  const selected = () => page.evaluate(() => window.rts?.selected());
  const at = await page.evaluate(() => window.rts?.onPage(108, 160));
  if (!at) throw new Error("the squad is not in view");
  await select(page, MORTAR);
  await page.keyboard.press("z");
  // Their own squad stands there. They wait until it has left.
  await pointAt(page, 108, 160);
  await expect(sign(page)).toHaveAttribute("data-says", "hold-fire");
  await page.mouse.dblclick(at.x, at.y);
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => orders(page)).toHaveLength(1);
  expect(await selected()).toEqual([MORTAR]);

  await page.keyboard.press("z");
  await page.keyboard.down("Shift");
  await page.mouse.dblclick(at.x, at.y);
  await page.keyboard.up("Shift");
  await page.keyboard.press("Escape");
  await expect.poll(() => orders(page)).toHaveLength(2);
  expect(await selected()).toEqual([MORTAR]);

  // Later it is a click like any other.
  await page.waitForTimeout(400);
  await page.mouse.click(at.x, at.y);
  expect(await selected()).toEqual([RIFLES]);
});
