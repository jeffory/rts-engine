/** The buildings that open one more unit each, and those units. */

import { expect, type Page, test } from "@playwright/test";
import { select } from "./apart.ts";
import { openAt } from "./battle.ts";
import { click, placeOf, purse, quarters, step, units, withMore } from "./match.ts";

/** How each side gets there, and what is in its row for builders. */
const SIDES = [
  {
    match: "match-swarm",
    file: "match-swarm",
    before: ["motor_pool", "motor_pool"],
    building: "drone_hangar",
    trains: 1,
    unit: "gun_drone",
    prey: "engineer_squad",
    builder: "engineer_squad",
  },
  {
    match: "match-regulars",
    file: "match-regulars",
    before: ["nest", "nest"],
    building: "larder",
    // Slingers and quillbacks.
    trains: 2,
    unit: "slinger",
    prey: "machine_gun_squad",
    builder: "brood_carrier",
  },
  {
    match: "match-swarm:guild,swarm",
    file: "match-swarm",
    before: ["conversion_yard", "conversion_yard"],
    building: "crusher",
    // Walkers and the excavator.
    trains: 2,
    unit: "walker",
    prey: "rifle_squad",
    builder: "rigger_team",
  },
] as const;
const row = (page: Page) => page.getByRole("region", { name: "What to build" });
const lit = (page: Page) => row(page).locator('.to-build[aria-pressed="true"] .name');

for (const { match, file, before, building, trains, unit, prey } of SIDES) {
  test(`a ${building} trains a ${unit}, which goes where it is sent and fights`, async ({
    page,
  }, info) => {
    test.slow();
    const base = [
      { player: 0, kind: before[0], at: [96, 232] as const },
      { player: 0, kind: before[1], at: [160, 232] as const },
      { player: 0, kind: building, at: [128, 204] as const },
    ];
    const enemies = [{ player: 1, kind: prey, at: [128, 150] as const }];
    await withMore(page, file, enemies, base, { led: false });
    const problems = await openAt(page, match, 1, { fog: false });
    const programs = () => page.evaluate(() => window.rts?.cost().programs);
    const compiled = await programs();
    await page.evaluate(() => window.rts?.camera({ x: 128, z: 200, distance: 60 }));
    await click(page, 128, 204);
    await expect(quarters(page).locator(".to-build:visible")).toHaveCount(trains);
    await page.screenshot({ path: info.outputPath("panel.png") });
    await page.keyboard.press("r");
    for (let i = 0; i < 60 && (await units(page, unit)).length === 0; i++) await step(page, 1);
    const fresh = await units(page, unit);
    expect(fresh).toHaveLength(1);
    await select(page, fresh);
    await step(page, 4);
    await page.screenshot({ path: info.outputPath("trained.png") });
    const left = () =>
      page.evaluate((prey) => {
        const all = window.rts?.state().entities.filter((e) => e.kind === prey && e.owner === 1);
        return all?.length ?? 0;
      }, prey);
    const all = await left();
    await page.evaluate(
      (units) => window.rts?.command(0, { move: { units, to_cm: [12_800, 15_000], attack: true } }),
      fresh,
    );
    await page.evaluate(() => window.rts?.camera({ x: 128, z: 165, distance: 60 }));
    for (let i = 0; i < 80 && (await left()) === all; i++) await step(page, 0.5);
    await page.screenshot({ path: info.outputPath("fights.png") });
    expect(await left()).toBeLessThan(all);
    // None of them was there when the page was loaded.
    expect(await programs(), "a shader was compiled in the match").toBe(compiled);
    expect(problems).toEqual([]);
  });
}

/** What there is for each of them. Only engineers lay sandbags, wire and mines. */
const GROUPS = {
  engineer_squad: ["Army", "Defence"],
  brood_carrier: ["Brood"],
  rigger_team: ["Mine"],
};

for (const { match, file, before, builder } of SIDES) {
  test(`the row for a ${builder} shows what opens what, at any size`, async ({ page }, info) => {
    await withMore(page, file, [], [{ player: 0, kind: before[0], at: [96, 232] }], { led: false });
    const problems = await openAt(page, match, 1);
    await page.addStyleTag({ content: "#dev { display: none }" });
    await select(page, await units(page, builder));
    await page.keyboard.press("b");
    await expect(row(page)).toBeVisible();
    await expect(row(page).locator(".build-group:visible")).toHaveText(GROUPS[builder]);
    await expect(row(page).getByText("the next")).toBeVisible({
      visible: GROUPS[builder].length > 1,
    });
    for (const [width, height] of [
      [1600, 900],
      [1366, 768],
      [911, 512],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.rts?.rendered());
      await page.screenshot({ path: info.outputPath(`row-${width}.png`) });
    }
    expect(problems).toEqual([]);
  });
}

test("a carrier begins with a nest, and one more key makes it a larder", async ({ page }) => {
  const nests = [96, 160].map((x) => ({ player: 0, kind: "nest", at: [x, 232] as const }));
  await withMore(page, "match-regulars", [], nests.slice(0, 1), { led: false });
  let problems = await openAt(page, "match-regulars", 1);
  const said = purse(page).getByRole("status");
  await select(page, (await units(page, "brood_carrier")).slice(0, 1));
  await page.keyboard.press("b");
  await expect(lit(page)).toHaveText("Nest");
  expect(await page.evaluate(() => window.rts?.site() !== undefined)).toBe(false);
  await page.keyboard.press("y");
  await expect(said).toHaveText("Needs 2 nests first");
  await expect(lit(page)).toHaveText("Nest");

  await withMore(page, "match-regulars", [], nests, { led: false });
  problems = [...problems, ...(await openAt(page, "match-regulars", 1))];
  await select(page, (await units(page, "brood_carrier")).slice(0, 1));
  await page.keyboard.press("b");
  // The page is told of the buildings a moment after the battle begins.
  await expect(row(page).locator(".to-build.locked")).toHaveCount(0);
  await page.keyboard.press("y");
  await expect(lit(page)).toHaveText("Larder");
  const at = await placeOf(page, 128, 204);
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  await page.mouse.click(at.x, at.y);
  await step(page, 0.05);
  await expect(page.locator("#selection")).toContainText("Going to grow a larder");
  // That was the last one, so nothing more is placed.
  await expect(row(page)).toBeHidden();
  expect(problems).toEqual([]);
});
