import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const select = (page: Page, units: readonly number[]) =>
  page.evaluate((units) => window.rts?.select([...units]), units);
/** The numbers beside the bars that are on show, by unit. */
const numbers = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(window.rts?.bars().map(({ unit, groups }) => [unit, [...groups]]) ?? []),
  );
/** Where the mouse is over nobody. */
const nowhere = async (page: Page) => {
  await page.mouse.move(300, 20);
  await expect.poll(() => numbers(page)).toEqual({});
};

test("units show the numbers of their groups with their health", async ({ page }, info) => {
  const problems = await openAt(page, "gap-held", 1900);
  const { rifles, garrison } = await page.evaluate(() => {
    const ours = window.rts?.state().entities.filter((e) => e.owner === 0) ?? [];
    const rifles = ours.filter((e) => e.kind === "rifle_squad").map((e) => e.unit ?? -1);
    return {
      rifles: [...new Set(rifles)],
      garrison: ours.find((e) => e.inside)?.unit ?? -1,
    };
  });
  const [a = -1, b = -1, c = -1] = rifles;
  await nowhere(page);
  await select(page, [a, b, garrison]);
  await expect.poll(() => numbers(page)).toEqual({ [a]: [], [b]: [], [garrison]: [] });
  await page.keyboard.press("Shift+Digit2");
  await select(page, [a, c]);
  await page.keyboard.press("Shift+Digit1");
  await expect.poll(() => numbers(page)).toEqual({ [a]: [1, 2], [c]: [1] });
  // Saved again, the group has others in it, and that shows at once.
  await select(page, [b, c, garrison]);
  await page.keyboard.press("Shift+Digit1");
  await expect.poll(() => numbers(page)).toEqual({ [b]: [1, 2], [c]: [1], [garrison]: [1, 2] });
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("numbers.png") });
  expect(problems).toEqual([]);
});

test("holding H shows the health of everybody", async ({ page }, info) => {
  const problems = await openAt(page, "skirmish", 500);
  await nowhere(page);
  const everybody = await page.evaluate(() => [
    ...new Set(window.rts?.state().entities.map(({ unit }) => String(unit))),
  ]);
  const shown = async () => Object.keys(await numbers(page));
  await page.keyboard.down("KeyH");
  await expect.poll(async () => (await shown()).sort()).toEqual(everybody.sort());
  await page.screenshot({ path: info.outputPath("everybody.png") });
  await page.keyboard.up("KeyH");
  await expect.poll(shown).toEqual([]);
  // Nobody says that the key was let go while another window has the keyboard.
  await page.keyboard.down("KeyH");
  await expect.poll(shown).toHaveLength(everybody.length);
  await page.evaluate(() => dispatchEvent(new Event("blur")));
  await expect.poll(shown).toEqual([]);
  expect(problems).toEqual([]);
});
