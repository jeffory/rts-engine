/** Those who fly high up, and what brings them down. */

import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";
import { click, quarters, step, units, withMore } from "./match.ts";

const row = (page: Page) => page.getByRole("region", { name: "What to build" });

/** Everybody of a kind, with how high above the ground they are drawn. */
const seen = (page: Page, kind: string) =>
  page.evaluate((kind) => {
    const all = window.rts?.state().entities.filter((e) => e.kind === kind) ?? [];
    return all.map(({ x = 0, z = 0, doing, health = 0, drawn }) => {
      const up = (drawn?.y ?? 0) - (window.rts?.heightAt(x, z) ?? 0);
      return { x, z, doing, health, up };
    });
  }, kind);

test("aircraft are selected and sent where they are seen, not on the ground below them", async ({
  page,
}, info) => {
  const problems = await openAt(page, "gunship-against-tanks", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 194, distance: 50 }));
  await cameraStill(page);
  const [ship] = await seen(page, "gunship");
  expect(ship?.up).toBeGreaterThan(10);
  const at = (up: number) =>
    page.evaluate(([x, z, up]) => window.rts?.onPage(x, z, up), [
      ship?.x ?? 0,
      ship?.z ?? 0,
      up,
    ] as const);
  const [below, above] = [await at(0), await at(ship?.up ?? 0)];
  if (!below || !above) throw new Error("it is not in view");
  expect(below.y - above.y).toBeGreaterThan(60);
  await page.mouse.click(below.x, below.y);
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([]);
  await page.mouse.click(above.x, above.y);
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([0]);
  await page.screenshot({ path: info.outputPath("gunship.png") });
  expect(problems).toEqual([]);
});

test("a flock dives at a mortar, and the flak car shoots it down", async ({ page }, info) => {
  const problems = await openAt(page, "flock-shot-down", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 130, distance: 55 }));
  let lowest = Number.POSITIVE_INFINITY;
  const first = (await seen(page, "flock")).length;
  let left = first;
  for (let i = 0; i < 200 && left > 0; i++) {
    await step(page, 0.25);
    const flock = await seen(page, "flock");
    left = flock.length;
    if (flock.some((one) => one.doing === "dive") && lowest === Number.POSITIVE_INFINITY)
      await page.screenshot({ path: info.outputPath("dives.png") });
    lowest = Math.min(lowest, ...flock.filter((o) => o.doing === "dive").map((o) => o.up));
  }
  expect(left).toBe(0);
  expect(first).toBe(10);
  expect((await seen(page, "flak_car"))[0]?.health).toBeGreaterThan(0);
  await step(page, 3);
  await page.screenshot({ path: info.outputPath("down.png") });
  expect(problems).toEqual([]);
});

const FIELDS = [
  { match: "match-swarm", school: "motor_pool", field: "landing_pad", unit: "Gunship" },
  { match: "match-regulars", school: "nest", field: "roost", unit: "Flock" },
  { match: "match-swarm:guild,swarm", school: "conversion_yard", field: "hoist", unit: "Lifter" },
];
for (const { match, school, field, unit } of FIELDS) {
  test(`a ${field.replace("_", " ")} trains a ${unit.toLowerCase()}, which has a card`, async ({
    page,
  }, info) => {
    const base = [
      { player: 0, kind: school, at: [96, 232] as const },
      { player: 0, kind: field, at: [160, 232] as const },
    ];
    await withMore(page, match.split(":")[0] ?? match, [], base, { led: false });
    const problems = await openAt(page, match, 1, { fog: false });
    await page.evaluate(() => window.rts?.camera({ x: 160, z: 226, distance: 60 }));
    await click(page, 160, 232);
    const button = quarters(page).getByRole("button", { name: new RegExp(unit) });
    await expect(button).toBeVisible();
    await button.hover();
    await expect(page.locator("#card")).toContainText(unit);
    await page.screenshot({ path: info.outputPath(`${field}.png`) });
    expect(problems).toEqual([]);
  });
}

test("the swarm of the player sees the roost in its row of buildings", async ({ page }) => {
  const base = [
    { player: 0, kind: "nest", at: [96, 232] as const },
    { player: 0, kind: "nest", at: [160, 232] as const },
  ];
  await withMore(page, "match-regulars", [], base, { led: false });
  const problems = await openAt(page, "match-regulars", 1, { fog: false });
  const [carrier] = await units(page, "brood_carrier");
  await page.evaluate((unit) => window.rts?.select([unit]), carrier ?? -1);
  await page.keyboard.press("b");
  await expect(row(page).getByRole("button", { name: /Roost/ })).toBeEnabled();
  expect(problems).toEqual([]);
});
