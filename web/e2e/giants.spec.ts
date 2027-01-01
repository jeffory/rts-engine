/** Those who blow themselves up, and the machine of which there is only one. */

import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { click, quarters, step, units, withMore } from "./match.ts";

const heads = (page: Page, kind: string) =>
  page.evaluate(
    (kind) => window.rts?.state().entities.filter((e) => e.kind === kind).length ?? 0,
    kind,
  );

/**
 * Goes on until nobody else dies for some time. Of those who burst, this says how many
 * went off and how many of them lie there.
 */
const fight = (page: Page) =>
  page.evaluate(async () => {
    const { rts } = window;
    if (!rts) return undefined;
    const all = () => rts.state().entities.filter(({ kind }) => kind === "burster").length;
    const bodies = () => rts.fallen().filter(({ model }) => model === "burster").length;
    const first = all();
    let [fell, left, calm] = [0, first, 0];
    for (let i = 0; i < 1_500 && left > 0 && calm < 300; i++) {
      const [lay, before] = [bodies(), left];
      await rts.step(1);
      await rts.rendered();
      left = all();
      calm = left < before ? 0 : calm + 1;
      fell += Math.max(0, bodies() - lay);
    }
    return { first, fell, burst: first - left - fell };
  });

test("whoever goes off in a trench leaves no body, and whoever is shot does", async ({
  page,
}, info) => {
  test.slow();
  const problems = await openAt(page, "burst-in-the-trench", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 124, distance: 45 }));
  const stormed = await fight(page);
  await page.screenshot({ path: info.outputPath("burst.png") });
  expect(stormed?.first).toBe(10);
  expect(stormed?.burst).toBeGreaterThan(1);

  await page.evaluate(() => window.rts?.load("bursters-shot", undefined, { fog: false }));
  const shot = await fight(page);
  await page.screenshot({ path: info.outputPath("shot.png") });
  expect(shot?.first).toBe(5);
  expect(shot?.fell).toBeGreaterThan(2);
  expect(problems).toEqual([]);
});

test("a crusher trains one excavator, and says why there is no second one", async ({
  page,
}, info) => {
  test.slow();
  const base = [
    { player: 0, kind: "conversion_yard", at: [96, 232] as const },
    { player: 0, kind: "conversion_yard", at: [160, 232] as const },
    { player: 0, kind: "crusher", at: [128, 204] as const },
  ];
  await withMore(page, "match-swarm", [], base, { led: false });
  const problems = await openAt(page, "match-swarm:guild,swarm", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 200, distance: 60 }));
  await click(page, 128, 204);
  const offer = quarters(page).locator(".to-build", { hasText: "Excavator" });
  await expect(offer).toBeVisible();
  // It is dearer than what one begins with.
  await expect(offer).toHaveClass(/dear/);
  for (let i = 0; i < 60 && (await offer.getAttribute("class"))?.includes("dear"); i++)
    await step(page, 5);
  await offer.hover();
  await expect(page.locator("#card h3")).toHaveText("Excavator");
  await expect(page.locator("#card .clicks")).toHaveText("Click trains one");
  await page.screenshot({ path: info.outputPath("card.png") });
  await offer.click();
  await step(page, 0.05);
  await expect(offer.locator(".why")).toHaveText("One at a time");
  await page.screenshot({ path: info.outputPath("one.png") });
  // That is the reason that it gives, and not that it is too dear.
  await offer.click();
  await expect(page.locator(".short")).toHaveText("One at a time");
  for (let i = 0; i < 25 && (await units(page, "excavator")).length === 0; i++) await step(page, 5);
  expect(await units(page, "excavator")).toHaveLength(1);
  await step(page, 6);
  await expect(offer.locator(".why")).toHaveText("One at a time");
  await page.screenshot({ path: info.outputPath("excavator.png") });
  expect(problems).toEqual([]);
});

test("the excavator goes through a bunker", async ({ page }, info) => {
  const problems = await openAt(page, "excavator-through-bunker", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 124, distance: 55 }));
  const standing = () =>
    page.evaluate(() => window.rts?.structures().filter((s) => s.health > 0).length);
  expect(await standing()).toBe(1);
  for (let i = 0; i < 120 && (await standing()) === 1; i++) await step(page, 0.5);
  await page.screenshot({ path: info.outputPath("falls.png") });
  expect(await standing()).toBe(0);
  expect(await heads(page, "excavator")).toBe(1);
  expect(problems).toEqual([]);
});
