import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectApart, select } from "./apart.ts";
import { cameraStill, openAt } from "./battle.ts";
import { click, purse, quarters, step, supplies, units, withMore } from "./match.ts";

/** What comes in every minute, as that part of the page says. */
const rate = async (part: Locator) =>
  Number(/\+(\d+) a minute/.exec((await part.textContent()) ?? "")?.[1]);
const waiting = (page: Page) => quarters(page).getByRole("button", { name: /: cancel$/ });
const points = (page: Page) => page.locator(".point-name:visible");

test("what is spent shows above the map, and what is missing in the same place", async ({
  page,
}, info) => {
  const problems = await openAt(page, "match-swarm", 1);
  const said = purse(page).getByRole("status");
  const [panel, map] = [
    await purse(page).boundingBox(),
    await page.locator("#minimap").boundingBox(),
  ];
  const below = (map?.y ?? 0) - (panel?.y ?? 0) - (panel?.height ?? 0);
  expect(below).toBeGreaterThan(0);
  expect(below).toBeLessThan(20);
  expect(panel?.x).toBeCloseTo(map?.x ?? 0, 0);
  expect(panel?.width).toBeCloseTo(map?.width ?? 0, 0);

  const before = await supplies(page);
  await page.keyboard.press("Tab");
  await page.keyboard.press("r");
  await step(page, 0.05);
  const price = before - (await supplies(page));
  await expect(purse(page).locator(".change")).toHaveText([`−${price}`]);
  await page.keyboard.press("Delete");
  await step(page, 0.05);
  await expect(purse(page).locator(".change").last()).toHaveText(`+${price}`);
  await expect(said).toBeEmpty();
  await expect(purse(page).locator(".change")).toHaveCount(0);

  // It costs all that there is, and a little had to be paid already.
  await page.keyboard.press("r");
  await step(page, 0.05);
  await page.keyboard.press("Escape");
  await select(page, await units(page, "engineer_squad"));
  await page.keyboard.press("b");
  await page.keyboard.press("i");
  await expect(said).toHaveText(/^\d+ short, in 0:\d\d$/);
  await page.screenshot({ path: info.outputPath("short.png") });
  await expect(said).toBeEmpty();
  expect(problems).toEqual([]);
});

test("a full army says so above the map", async ({ page }, info) => {
  const army = purse(page).locator(".army");
  await openAt(page, "match-swarm", 1);
  await expect(army).toHaveText("31/150");
  await expect(army).not.toHaveClass(/full/);
  const squads = Array.from({ length: 15 }, (_, i) => {
    return { player: 0, kind: "rifle_squad", at: [90 + 5 * i, 210] } as const;
  });
  await withMore(page, "match-swarm", squads);
  const problems = await openAt(page, "match-swarm", 1);
  const said = purse(page).getByRole("status");
  await expect(army).toHaveText("151/150");
  await expect(army).toHaveClass(/full/);
  await expect(said).toBeEmpty();
  await page.keyboard.press("Tab");
  const before = await supplies(page);
  await page.keyboard.press("r");
  await expect(said).toHaveText("The army is full");
  await page.screenshot({ path: info.outputPath("full.png") });
  await step(page, 0.05);
  expect(await supplies(page)).toBe(before);
  expect(problems).toEqual([]);
});

for (const [scenario, building] of [
  ["match-swarm", "barracks"],
  ["match-regulars", "nest"],
] as const) {
  test(`nothing covers anything else in ${scenario}, at any size`, async ({ page }, info) => {
    test.slow();
    // Far from here two buildings are shot at, and each has an alert of its own.
    const places = [40, 215];
    await withMore(
      page,
      scenario,
      places.map((x) => ({ player: 1, kind: "heavy_vehicle", at: [x, 50] })),
      places.map((x) => ({ player: 0, kind: building, at: [x, 80] })),
    );
    await openAt(page, scenario, 1);
    await page.addStyleTag({ content: "#dev { display: none }" });
    await expect
      .poll(async () => {
        await step(page, 1);
        return page.locator("#alerts button").count();
      })
      .toBeGreaterThan(1);
    const all = await page.evaluate(() => {
      const ours = window.rts?.state().entities.filter((e) => e.owner === 0) ?? [];
      return [...new Set(ours.map(({ unit }) => unit ?? -1))];
    });
    await select(page, all);
    for (const group of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      await page.keyboard.press(`Shift+Digit${group}`);
    }
    await page.keyboard.press("=");
    await page.screenshot({ path: info.outputPath("apart.png") });
    await expectApart(page, all);
  });
}

test("a chosen building trains whoever can be paid for, and sends them to its mark", async ({
  page,
}, info) => {
  const problems = await openAt(page, "match-swarm", 1);
  const before = await supplies(page);
  expect(await rate(purse(page))).toBeGreaterThan(30);
  await expect(quarters(page)).toBeHidden();
  await click(page, 128, 230);
  await expect(quarters(page)).toContainText("Command post");
  await expect(quarters(page)).toContainText("Trains nobody");

  // The whole price is due at once, and comes back.
  await page.keyboard.press("r");
  await step(page, 0.05);
  await expect(waiting(page)).toHaveCount(1);
  const price = before - (await supplies(page));
  expect(price).toBeGreaterThan(20);
  await page.keyboard.press("r");
  await step(page, 0.05);
  await expect(waiting(page)).toHaveCount(2);
  await waiting(page).first().click();
  await step(page, 0.05);
  await expect(waiting(page)).toHaveCount(1);
  expect(await supplies(page)).toBe(before - price);

  await click(page, 146, 226, "right");
  await step(page, 1);
  await expect(quarters(page)).toContainText("New units go to the mark");
  await page.screenshot({ path: info.outputPath("training.png") });
  expect(await units(page, "engineer_squad")).toHaveLength(1);
  await step(page, 32);
  const [, fresh] = await units(page, "engineer_squad");
  const at = await page.evaluate(
    (unit) => window.rts?.state().entities.find((e) => e.unit === unit),
    fresh,
  );
  expect(Math.hypot((at?.x ?? 0) - 146, (at?.z ?? 0) - 226)).toBeLessThan(6);

  // Units and a building are never selected at once.
  await page.evaluate((unit) => window.rts?.select([unit]), fresh ?? -1);
  await expect(quarters(page)).toBeHidden();
  await click(page, 128, 230);
  await expect(quarters(page)).toBeVisible();
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(quarters(page)).toBeHidden();
  expect(problems).toEqual([]);
});

test("Tab chooses a building that trains somebody, if no units are selected", async ({ page }) => {
  const problems = await openAt(page, "match-swarm", 1);
  await page.keyboard.press("Tab");
  await expect(quarters(page)).toContainText("Command post");
  await page.keyboard.press("Escape");
  await expect(quarters(page)).toBeHidden();
  await page.keyboard.press("Shift+Tab");
  await expect(quarters(page)).toContainText("Command post");
  await page.keyboard.press("Escape");

  // With units selected it goes through their kinds, as always.
  const [rifles = -1] = await units(page, "rifle_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), rifles);
  await page.keyboard.press("Tab");
  await expect(quarters(page)).toBeHidden();
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([rifles]);
  expect(problems).toEqual([]);
});

test("buildings show their price, and one that is too expensive cannot be chosen", async ({
  page,
}, info) => {
  const problems = await openAt(page, "match-swarm", 1);
  const [engineers = -1] = await units(page, "engineer_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), engineers);
  await page.keyboard.press("b");
  const row = page.getByRole("region", { name: "What to build" });
  await expect(row.locator(".to-build:visible .name")).toHaveText([
    "Barracks",
    "Motor pool",
    "Tank works",
  ]);
  await expect(row.getByRole("button", { name: /Barracks/ })).toContainText("100");
  // It costs all that there is, and a little had to be paid already.
  await page.evaluate(() => {
    const main = window.rts?.structures().find((s) => s.owner === 0)?.id ?? -1;
    return window.rts?.command(0, { train: { structure: main, kind: "engineer_squad" } });
  });
  await step(page, 0.05);
  await expect(row.getByRole("button", { name: /Tank works/ })).toContainText(/in 0:\d\d/);
  await page.screenshot({ path: info.outputPath("prices.png") });
  await page.keyboard.press("i");
  expect(await page.evaluate(() => window.rts?.site())).toBeUndefined();

  const before = await supplies(page);
  await page.keyboard.press("t");
  await cameraStill(page);
  const at = await page.evaluate(() => window.rts?.onPage(104, 226));
  await page.mouse.move(at?.x ?? 0, at?.y ?? 0);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  await page.mouse.click(at?.x ?? 0, at?.y ?? 0);
  await step(page, 0.05);
  // On a slow computer the page shows it a little later.
  await expect.poll(async () => before - (await supplies(page))).toBeGreaterThan(90);
  expect(problems).toEqual([]);
});

test("points say whose they are, and whoever takes one earns more", async ({ page }, info) => {
  const problems = await openAt(page, "match-swarm", 1);
  await page.evaluate(() => window.rts?.camera({ x: 74, z: 206, distance: 70, heading: 0 }));
  const [main, more] = [await rate(purse(page)), await rate(points(page))];
  expect(more).toBeGreaterThan(0);
  await expect(points(page)).toHaveText([`Fuel dumpNobody’s, +${more} a minute`]);
  const [rifles = -1] = await units(page, "rifle_squad");
  await page.evaluate((unit) => {
    return window.rts?.command(0, { move: { units: [unit], to_cm: [7400, 20600] } });
  }, rifles);
  await expect
    .poll(async () => {
      await step(page, 1);
      return points(page).textContent();
    })
    .toMatch(/Ours in \d+ s/);
  await page.screenshot({ path: info.outputPath("taking.png") });
  await step(page, 11);
  await expect(points(page)).toHaveText([`Fuel dump+${more} a minute`]);
  await expect(purse(page)).toContainText(`+${main + more} a minute`);
  expect(problems).toEqual([]);
});

test("a click on the enemy's base tears it down, for those who have something for it", async ({
  page,
}) => {
  const problems = await openAt(page, "match-swarm", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 32, distance: 90, heading: 0 }));
  await cameraStill(page);
  const at = await page.evaluate(() => window.rts?.onPage(128, 26));
  const from = (unit: number) =>
    page.evaluate((unit) => {
      return window.rts?.state().entities.find((e) => e.unit === unit)?.z ?? 0;
    }, unit);
  for (const [kind, words] of [
    ["engineer_squad", "Tear it down. It shoots up to 60 m"],
    ["rifle_squad", ""],
  ] as const) {
    const [unit = -1] = await units(page, kind);
    await page.evaluate((unit) => window.rts?.select([unit]), unit);
    await page.mouse.move((at?.x ?? 0) + 5, at?.y ?? 0);
    await page.mouse.move(at?.x ?? 0, at?.y ?? 0);
    await expect.poll(() => page.evaluate(() => window.rts?.sign()?.words)).toBe(words);
    const before = await from(unit);
    await page.mouse.click(at?.x ?? 0, at?.y ?? 0, { button: "right" });
    await step(page, 5);
    // North, where that base is.
    expect(await from(unit), kind).toBeLessThan(before - 5);
  }
  expect(problems).toEqual([]);
});

test("whoever does nothing loses, and hears how it went", async ({ page }, info) => {
  test.setTimeout(90_000);
  const problems = await openAt(page, "match-swarm", 1);
  const card = page.getByRole("dialog");
  for (let minute = 0; minute < 15 && !(await card.isVisible()); minute++) await step(page, 60);
  await expect(card).toContainText("You lost the match");
  await expect(card).toContainText("Your command post has fallen");
  await expect(card).toContainText("Enemies killed");
  await expect(card.getByRole("img", { name: /^Points over time/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("lost.png") });
  expect(problems).toEqual([]);
});
