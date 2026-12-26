import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const selected = (page: Page) => page.evaluate(() => window.rts?.selected() ?? []);
const select = (page: Page, units: readonly number[]) =>
  page.evaluate((units) => window.rts?.select([...units]), units);
const says = (page: Page) => page.locator("#selection .says");
/** Until the page shows what the key did. What was there before may look the same. */
const press = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await page.evaluate(() => window.rts?.rendered());
};

/** Our units, by what they are and where. */
const ours = (page: Page) =>
  page.evaluate(() => {
    const units = new Map<number, { unit: number; kind: string; inside: boolean }>();
    for (const e of window.rts?.state().entities ?? []) {
      const unit = e.unit ?? -1;
      if (e.owner === 0) units.set(unit, { unit, kind: e.kind ?? "", inside: e.inside });
    }
    return [...units.values()].sort((a, b) => a.unit - b.unit);
  });

test("G selects everybody who fights, and then leaves out who holds a trench or a gun", async ({
  page,
}, info) => {
  const problems = await openAt(page, "gap-held", 1900);
  const all = await ours(page);
  const fighters = all.filter(({ kind, inside }) => kind !== "engineer_squad" && !inside);
  expect(all.some(({ kind }) => kind === "engineer_squad")).toBe(true);
  expect(all.some(({ inside }) => inside)).toBe(true);

  await page.keyboard.press("KeyG");
  expect(await selected(page)).toEqual(fighters.map(({ unit }) => unit));
  await expect(says(page)).toHaveText(/^\d+ of them in trenches or at guns\. G leaves those out$/);
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("army.png") });
  const holding = Number.parseInt((await says(page).textContent()) ?? "", 10);
  expect(holding).toBeGreaterThan(0);
  await page.keyboard.press("KeyG");
  expect(await selected(page)).toHaveLength(fighters.length - holding);
  await expect(says(page)).toHaveText(
    `${holding} in trenches or at guns left out. G takes them too`,
  );
  await page.keyboard.press("KeyG");
  expect(await selected(page)).toHaveLength(fighters.length);

  await select(page, [fighters[0]?.unit ?? -1]);
  await expect(says(page)).toHaveText("");
  expect(problems).toEqual([]);
});

test("Tab goes through the kinds of the selected units", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  const all = await ours(page);
  const some = ["rifle_squad", "engineer_squad", "heavy_vehicle"].flatMap((wanted) =>
    all.filter(({ kind }) => kind === wanted).slice(0, 2),
  );
  await select(
    page,
    some.map(({ unit }) => unit),
  );
  const lit = page.locator("#selection .in-use .name");
  const trench = page.getByRole("button", { name: "Dig a trench" });
  const focused = () => page.evaluate(() => document.activeElement?.tagName);
  await expect(trench).toBeEnabled();
  await expect(lit).toHaveCount(0);

  const seen = new Set<string>();
  for (let i = 0; i < 3; i++) {
    await press(page, "Tab");
    await expect(says(page)).toContainText("Tab: the next");
    const names = [...new Set(await lit.allTextContents())];
    expect(names).toHaveLength(1);
    seen.add(names[0] ?? "");
    // Only what this kind can do.
    await expect(trench).toBeEnabled({ enabled: names[0] === "Engineer" });
    await page.keyboard.press("KeyT");
    expect(await page.evaluate(() => window.rts?.planning())).toBe(names[0] === "Engineer");
    if (names[0] === "Engineer") {
      await page.screenshot({ path: info.outputPath("one-kind.png") });
      await press(page, "Escape");
    }
  }
  expect([...seen].sort()).toEqual(["Engineer", "Rifle", "Tank"]);
  expect(await focused()).toBe("BODY");
  const [last] = await lit.allTextContents();
  await page.keyboard.press("Shift+Tab");
  await expect(lit.first()).not.toHaveText(last ?? "");

  // They all are still selected, and all go where they are sent.
  expect(await selected(page)).toHaveLength(some.length);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 168, distance: 90, heading: 0 }));
  await page.waitForTimeout(500);
  await page.mouse.click(800, 220, { button: "right" });
  const going = () =>
    page.evaluate(async () => {
      const units = window.rts?.selected() ?? [];
      const routes = (await window.rts?.routes(units)) ?? [];
      return routes.filter(({ points }) => points.length > 0).length;
    });
  await expect.poll(going).toBe(some.length);
  // The button for idle engineers goes, and would take the keyboard with it.
  await expect(page.locator("#sight .rung.idle")).toBeHidden();

  await press(page, "Escape");
  await expect(lit).toHaveCount(0);
  await expect(trench).toBeEnabled();
  expect(await selected(page), "Escape was for the kind").toHaveLength(some.length);
  await press(page, "Escape");
  expect(await selected(page)).toEqual([]);

  // With nobody selected, or from a button, it goes from button to button.
  await press(page, "Tab");
  expect(await focused()).toBe("BUTTON");
  await page.keyboard.press("KeyG");
  const first = await page.evaluate(() => document.activeElement?.outerHTML);
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.outerHTML)).not.toBe(first);
  await expect(lit).toHaveCount(0);
  expect(problems).toEqual([]);
});
