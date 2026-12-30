import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { click, placeOf, quarters, step, supplies, units, withMore } from "./match.ts";

const select = (page: Page, all: number[]) => page.evaluate((all) => window.rts?.select(all), all);
const camera = (page: Page, x: number, z: number, distance = 75) =>
  page.evaluate((to) => window.rts?.camera(to), { x, z, distance });
const mouths = (page: Page) =>
  page.evaluate(async () => {
    const all = window.rts?.structures().filter(({ owner }) => owner === 0) ?? [];
    return all.slice(1).map(({ x, z, finished }) => ({ x, z, finished }));
  });
/** How many of a unit are within so many metres of a place. */
const near = (page: Page, unit: number, x: number, z: number, metres = 18) =>
  page.evaluate(
    ([unit, x, z, metres]) => {
      const all = window.rts?.state().entities.filter((e) => e.unit === unit) ?? [];
      const there = all.filter((e) => Math.hypot((e.x ?? 0) - x, (e.z ?? 0) - z) < metres);
      return [there.length, all.length];
    },
    [unit, x, z, metres] as const,
  );

test("a delver opens a second mouth from below, and a pack goes through", async ({
  page,
}, info) => {
  test.setTimeout(120_000);
  const [home, out] = [
    { x: 100, z: 214 },
    { x: 60, z: 172 },
  ];
  await withMore(
    page,
    "match-regulars",
    [
      { player: 0, kind: "delver", at: [108, 206] },
      { player: 0, kind: "carver_pack", at: [100, 200] },
    ],
    [{ player: 0, kind: "tunnel_mouth", at: [home.x, home.z] }],
    { led: false },
  );
  const problems = await openAt(page, "match-regulars", 1);
  const [delver = -1] = await units(page, "delver");
  const packs = await units(page, "carver_pack");
  const pack = packs.at(-1) ?? -1;
  await step(page, 0.5);

  // With one mouth there is nowhere to go, and the sign says so.
  await camera(page, 100, 205);
  await select(page, [pack]);
  const first = await placeOf(page, home.x, home.z);
  await page.mouse.move(first.x, first.y);
  await expect(page.locator("#sign")).toHaveText("It takes a second mouth to go through");

  await page.mouse.click(first.x, first.y);
  await expect(quarters(page)).toContainText("Needs a second mouth");

  // A delver is offered nothing else, so there is nothing to choose.
  await select(page, [delver]);
  await expect(
    page.locator("#selection .order:visible", { hasText: "Tunnel mouth" }),
  ).toBeEnabled();
  await page.keyboard.press("b");
  await expect(page.getByRole("region", { name: "What to build" })).toBeHidden();
  await camera(page, out.x + 8, out.z + 8);
  const place = await placeOf(page, out.x, out.z);
  await page.mouse.move(place.x, place.y);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  const before = await supplies(page);
  await page.mouse.click(place.x, place.y);
  await step(page, 0.05);
  await expect.poll(async () => before - (await supplies(page))).toBeGreaterThan(30);
  // It goes down at the first one, and is out of sight until it has opened this one.
  for (let i = 0; i < 40; i++) {
    await step(page, 0.5);
    if ((await page.locator("#selection").textContent())?.includes("Digging a tunnel")) break;
  }
  await expect(page.locator("#selection")).toContainText("Digging a tunnel");
  await page.screenshot({ path: info.outputPath("from-below.png") });
  // It takes some 12 seconds to get there, and as long to open it.
  await step(page, 18);
  await page.screenshot({ path: info.outputPath("opening.png") });
  await step(page, 10);
  expect((await mouths(page)).map(({ finished }) => finished)).toEqual([true, true]);
  await step(page, 2);
  expect((await near(page, delver, out.x, out.z))[0]).toBe(1);
  await page.screenshot({ path: info.outputPath("opened.png") });

  await select(page, [pack]);
  await page.mouse.move(place.x + 2, place.y);
  await expect(page.locator("#sign")).toHaveText("Through the tunnel to here");
  await click(page, out.x, out.z, "right");
  let seen = "";
  for (let i = 0; i < 40 && !seen.includes("In a tunnel"); i++) {
    await step(page, 0.25);
    seen = (await page.locator("#selection").textContent()) ?? "";
  }
  expect(seen).toContain("In a tunnel");
  // Whoever clicks there once more means the same.
  await page.mouse.move(place.x + 3, place.y);
  await expect(page.locator("#sign")).toHaveText("Through the tunnel to here");
  await click(page, out.x, out.z, "right");
  await step(page, 9);
  const [there = 0, all = 0] = await near(page, pack, out.x, out.z, 24);
  expect(all).toBeGreaterThan(4);
  expect(there).toBe(all);
  await page.screenshot({ path: info.outputPath("through.png") });
  expect(problems).toEqual([]);
});

test("new packs go through the tunnel if they are sent to a mouth", async ({ page }) => {
  await withMore(
    page,
    "match-regulars",
    [],
    [
      { player: 0, kind: "tunnel_mouth", at: [104, 212] },
      { player: 0, kind: "tunnel_mouth", at: [150, 190] },
    ],
    { led: false },
  );
  const problems = await openAt(page, "match-regulars", 1);
  await step(page, 0.2);
  await camera(page, 128, 212, 95);
  await click(page, 128, 228);
  await expect(quarters(page).getByRole("heading")).toHaveText("Hive");
  await click(page, 150, 190, "right");
  await step(page, 0.05);
  await expect(quarters(page)).toContainText("New units go through the tunnel");
  await page.waitForTimeout(400);
  await click(page, 150, 190);
  await expect(quarters(page)).toContainText("Leads to the other mouth");
  expect(problems).toEqual([]);
});

test("a tunnel of the enemy at the base is told, wherever the player looks", async ({ page }) => {
  await withMore(
    page,
    "match-regulars",
    [{ player: 0, kind: "carver_pack", at: [90, 200] }],
    [{ player: 1, kind: "tunnel_mouth", at: [80, 200] }],
    { led: false },
  );
  const problems = await openAt(page, "match-regulars", 1);
  await page.evaluate(() => window.rts?.camera({ x: 200, z: 60 }));
  await step(page, 1);
  await expect(page.getByRole("log")).toContainText("Tunnel mouth of the enemy opens");
  expect(problems).toEqual([]);
});
