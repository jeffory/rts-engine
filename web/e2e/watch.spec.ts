/** Matches in which the computer plays both sides, and the player only watches. */

import { expect, type Page, test } from "@playwright/test";
import { noted, open } from "./battle.ts";
import { purse, step } from "./match.ts";

/** Where the mouse is while nothing is asked of it. */
const MIDDLE = [960, 400] as const;

const score = (page: Page) => page.getByRole("region", { name: "Both sides" });
const chosenIn = (page: Page, row: string) =>
  page.getByRole("group", { name: row, exact: true }).locator('[aria-pressed="true"]');
/** Who has given orders, and how many. */
const orders = (page: Page) =>
  page.evaluate(async () => {
    const { commands } = JSON.parse((await window.rts?.replay()) ?? "null");
    const by = commands.map(({ player }: { player: number }) => player);
    return [0, 1].map((player) => by.filter((one: number) => one === player).length);
  });
/** Whose units the page knows of. */
const owners = (page: Page) =>
  page.evaluate(() => {
    const all = window.rts?.state().entities ?? [];
    return [...new Set(all.map(({ owner }) => owner))].sort();
  });

/** Opens a match to watch, and stops it after so many seconds. It is the same one each time. */
async function watch(page: Page, scenario: string, seconds: number): Promise<string[]> {
  const problems = await open(page, `${scenario}&watch`);
  await page.evaluate(async (scenario) => {
    await window.rts?.pause();
    await window.rts?.load(scenario);
  }, scenario);
  await step(page, seconds);
  return problems;
}

/** Until the field behind the start screen can be seen. */
async function shown(page: Page): Promise<void> {
  await page.waitForFunction(() => window.rts !== undefined);
  await expect(page.locator("body")).not.toHaveClass(/covered/);
}

async function chooseToWatch(page: Page): Promise<string[]> {
  const problems = noted(page);
  await page.goto("/");
  await shown(page);
  await page.getByRole("button", { name: "Skirmish" }).click();
  await expect(chosenIn(page, "You")).toHaveText("Play");
  await page.getByRole("button", { name: "Watch", exact: true }).click();
  return problems;
}

test("the start screen lets the computer play both sides", async ({ page }, info) => {
  const problems = await chooseToWatch(page);
  await expect(chosenIn(page, "You")).toHaveText("Watch");
  await shown(page);
  await expect(page.locator(".start")).toContainText("The computer plays both sides");
  // Neither side is that of the player now.
  await expect(page.getByRole("group", { name: "You play" })).toBeHidden();
  await expect(page.locator(".start .like:visible")).toHaveCount(0);
  await expect(chosenIn(page, "South")).toHaveText("Regulars");
  await expect(chosenIn(page, "North")).toHaveText("Swarm");
  await expect(page.locator(".tag:visible", { hasText: "Your command post" })).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("watch.png") });
  // Both can still be chosen, and so can the level, which is that of both.
  await page.getByRole("group", { name: "South" }).getByRole("button", { name: "Guild" }).click();
  await page.getByRole("button", { name: "Harder" }).click();
  await shown(page);
  const sides = await page.evaluate(async () => {
    const { scenario } = JSON.parse((await window.rts?.replay()) ?? "null");
    return scenario.skirmish.sides;
  });
  // Only sides that the computer plays have a level.
  expect(sides).toMatchObject([
    { side: "guild", plays: "harder" },
    { side: "swarm", plays: "harder" },
  ]);
  await page.getByRole("button", { name: "Begin" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-where", "battle", { timeout: 15_000 });
  await expect(score(page)).toBeVisible();
  // The field can be seen from one end to the other, and the clock shows how fast it goes.
  expect(await page.evaluate(() => window.rts?.camera({}))).toMatchObject({ x: 128, z: 128 });
  await expect(page.getByRole("button", { name: /faster/i })).toBeVisible();
  expect(problems).toEqual([]);
});

test("a battle that the computer cannot play is played as always", async ({ page }) => {
  const problems = await chooseToWatch(page);
  await page.getByRole("button", { name: "Hold the gap" }).click();
  await shown(page);
  await page.getByRole("button", { name: "Begin" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-where", "battle", { timeout: 15_000 });
  await expect(page.locator("#battle")).toContainText("First wave");
  expect(problems).toEqual([]);
});

test("both sides are led by the computer, and whoever watches sees all of it", async ({
  page,
}, info) => {
  const problems = await watch(page, "match-swarm", 150);
  const [south = 0, north = 0] = await orders(page);
  expect(south).toBeGreaterThan(5);
  expect(north).toBeGreaterThan(5);
  expect(await owners(page)).toEqual([0, 1]);
  // They still have to find each other: the fog is only gone for whoever watches.
  const { scenario } = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "null");
  expect(scenario.fog).not.toBe(false);
  const rows = score(page).locator(":scope > div");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Regulars");
  await expect(rows.nth(1)).toContainText("Swarm");
  await expect(purse(page)).toBeHidden();
  // Points are told by the names of the sides.
  const points = page.locator("#point-signs > *");
  await expect(points.first()).toBeAttached();
  const told = await page.locator("[aria-label^='The crossing:']").getAttribute("aria-label");
  expect(told).toMatch(/Regulars|Swarm|Nobody|Fought/);
  await page.screenshot({ path: info.outputPath("both.png") });
  for (const [name, x, z] of [
    ["south", 128, 215],
    ["north", 128, 40],
  ] as const) {
    await page.evaluate(([x, z]) => window.rts?.camera({ x, z, distance: 70 }), [x, z] as const);
    await page.evaluate(() => window.rts?.rendered());
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
  }
  expect(problems).toEqual([]);
});

test("whoever watches gives no orders, whatever they click or press", async ({ page }, info) => {
  const problems = await watch(page, "match-swarm", 60);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 222, distance: 60 }));
  await page.evaluate(() => window.rts?.rendered());
  const before = await orders(page);
  const [x, y] = MIDDLE;
  // A box around all that is in view, the whole army, and the next one without work.
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(1500, 800, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("Control+KeyA");
  for (const key of ["Period", "KeyF", "KeyH", "KeyB", "KeyZ", "Digit1", "KeyG", "KeyT"]) {
    await page.keyboard.press(key);
  }
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).toHaveAttribute("data-where", "menu");
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).toHaveAttribute("data-where", "battle");
  // A click on their main building does not open what it trains.
  const base = await page.evaluate(() => window.rts?.onPage(128, 230));
  if (!base) throw new Error("the base is in view");
  await page.mouse.click(base.x, base.y);
  await expect(page.getByRole("region", { name: "Chosen building" })).toBeHidden();
  await page.mouse.click(x, y, { button: "right" });
  await page.screenshot({ path: info.outputPath("clicked.png") });
  expect(await orders(page)).toEqual(before);
  // Nobody is told that they are under attack, as nothing there is theirs.
  await step(page, 200);
  expect(await page.evaluate(() => window.rts?.alerts())).toEqual([]);
  expect(problems).toEqual([]);
});

test("a link to a match shows another one every time", async ({ page }) => {
  const seedOf = async () => {
    await open(page, "match-swarm&watch");
    return page.evaluate(async () => JSON.parse((await window.rts?.replay()) ?? "null").seed);
  };
  const first = await seedOf();
  expect(first).toBeDefined();
  expect(await seedOf()).not.toBe(first);
});

test("the last page says which side has won", async ({ page }, info) => {
  test.setTimeout(120_000);
  // The hands of the guild are too few for so many packs, but their headquarters holds
  // out for a while.
  const problems = await watch(page, "match-swarm:guild,swarm", 1);
  const card = page.getByRole("dialog");
  for (let minute = 0; minute < 20 && !(await card.isVisible()); minute++) await step(page, 60);
  await expect(card.getByRole("heading").first()).toHaveText("The Swarm won");
  await expect(card).toContainText("The headquarters of the Guild has fallen");
  await expect(card).toContainText("Guild lost");
  await expect(card).toContainText("Points of the Swarm");
  await expect(card).not.toContainText(/\b(you|your)\b/i);
  await expect(card.getByRole("button", { name: /Watch again/ })).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: info.outputPath("won.png") });
  await card.getByRole("button", { name: /Watch again/ }).click();
  await expect(card).toBeHidden();
  await expect(score(page)).toBeVisible();
  expect(problems).toEqual([]);
});
