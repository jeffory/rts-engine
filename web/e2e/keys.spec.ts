import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

/** Before the page is opened, as if the player had been here before. */
const remember = (page: Page, name: string, value: string) =>
  page.addInitScript(([name, value]) => localStorage.setItem(name, value), [name, value] as const);
const rendered = (page: Page) => page.evaluate(() => window.rts?.rendered());
const press = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await rendered(page);
};
const heading = (page: Page) => page.evaluate(() => window.rts?.camera({}).heading ?? 0);

test("keys that were changed work, and are named wherever one is named", async ({ page }, info) => {
  await remember(
    page,
    "keys",
    JSON.stringify({ attack: "KeyJ", idle: "Slash", view1: "KeyT", trench: "KeyU", sound: "F" }),
  );
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(async () => {
    window.rts?.select([0]);
    await window.rts?.rendered();
  });
  const attack = page.getByRole("button", { name: "Attack-move" });
  await expect(attack.locator("kbd")).toHaveText("J");
  await press(page, "KeyF");
  await expect(attack).toHaveAttribute("aria-pressed", "false");
  await press(page, "KeyJ");
  await expect(attack).toHaveAttribute("aria-pressed", "true");
  await press(page, "Escape");

  await press(page, "KeyT");
  await expect(page.locator("#alerts")).toContainText("Shift and T saves this view");
  await press(page, "Shift+KeyT");
  await expect(page.locator("#alerts")).toContainText("View saved on the key T");
  await page.waitForTimeout(200);
  await page.screenshot({ path: info.outputPath("changed.png") });
  await expect(page.locator(".rung.idle kbd")).toHaveText("/");
  // A key that no keyboard has is as good as none.
  await expect(page.getByRole("button", { name: "Sound", exact: true })).toHaveText("M");

  await press(page, "KeyK");
  await expect(page.locator("#menu").getByText("J, click", { exact: true })).toBeVisible();
  await expect(page.locator("#menu").getByText("U, clicks", { exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test("a memory full of nonsense does not keep a battle from starting", async ({ page }) => {
  await remember(page, "keys", '{"turnLeft":"Digit3","turnRight":{},"nobody":"KeyJ"');
  await remember(page, "printed", "[7]");
  await remember(page, "sound", "loud");
  const problems = await openAt(page, "sandbox", 1);
  const before = await heading(page);
  await page.keyboard.down("KeyE");
  await expect.poll(() => heading(page)).not.toBe(before);
  await page.keyboard.up("KeyE");
  expect(problems).toEqual([]);
});
