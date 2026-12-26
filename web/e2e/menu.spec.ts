import { expect, type Page, test } from "@playwright/test";
import { open, openAt } from "./battle.ts";

const body = (page: Page) => page.locator("body");
const menu = (page: Page) => page.getByRole("dialog", { name: "Menu" });
const tick = (page: Page) => page.evaluate(() => window.rts?.state().tick ?? 0);
const selected = (page: Page) => page.evaluate(() => window.rts?.selected() ?? []);

async function expectStill(page: Page, still: boolean): Promise<void> {
  // What was on its way arrives first.
  await page.waitForTimeout(200);
  const before = await tick(page);
  await page.waitForTimeout(400);
  const passed = (await tick(page)) - before;
  if (still) expect(passed).toBe(0);
  else expect(passed).toBeGreaterThan(0);
}

test("Escape opens the menu once there is nothing left to put away", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.resume());
  await page.evaluate(() => window.rts?.select([0]));
  await page.keyboard.press("KeyF");
  await expect(page.getByRole("button", { name: "Attack-move" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.keyboard.press("Escape");
  expect.soft(await selected(page)).toEqual([0]);
  await page.keyboard.press("Escape");
  expect(await selected(page)).toEqual([]);
  await expect(menu(page)).toBeHidden();
  // What the sandbox would put down is a tool as well.
  await page.selectOption("select[name=drop]", "mortar");
  await page.keyboard.press("Escape");
  await expect(page.locator("select[name=drop]")).toHaveValue("");
  await expect(menu(page)).toBeHidden();
  await page.getByRole("button", { name: "Sound", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".flap.volume")).toBeHidden();
  await expect(menu(page)).toBeHidden();
  await expectStill(page, false);

  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeVisible();
  await expect(menu(page)).toContainText("Sandbox");
  await expectStill(page, true);
  await page.screenshot({ path: info.outputPath("menu.png") });
  // Nothing in the battle hears of a key now.
  const before = await page.evaluate(() => window.rts?.camera({}).x);
  await page.keyboard.down("KeyD");
  await page.waitForTimeout(300);
  await page.keyboard.up("KeyD");
  await page.keyboard.press("KeyG");
  await page.keyboard.press("Space");
  expect(await page.evaluate(() => window.rts?.camera({}).x)).toBe(before);
  expect(await selected(page)).toEqual([]);
  await expectStill(page, true);

  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expectStill(page, false);
  expect(problems).toEqual([]);
});

test("a battle that the player had stopped stays so after the menu", async ({ page }) => {
  await open(page, "sandbox");
  await page.keyboard.press("Space");
  await expect(page.locator(".paused")).toBeVisible();
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.locator(".paused")).toBeHidden();
  await page.getByRole("button", { name: "Go on" }).click();
  await expect(page.locator(".paused")).toBeVisible();
  await expectStill(page, true);
});

test("starting again asks once more", async ({ page }) => {
  const problems = await openAt(page, "skirmish", 200);
  await page.keyboard.press("Escape");
  await page.keyboard.press("KeyR");
  const again = menu(page).getByRole("button", { name: "Really start again?" });
  await expect(again).toBeVisible();
  expect(await tick(page)).toBeGreaterThanOrEqual(200);
  await page.keyboard.press("Escape");
  await expect(again).toBeHidden();
  await expect(menu(page), "Escape was for the question").toBeVisible();
  await menu(page).getByRole("button", { name: "Start again" }).click();
  await again.click();
  await expect(menu(page)).toBeHidden();
  await page.waitForFunction(() => window.rts?.begun());
  expect(await tick(page)).toBeLessThan(100);
  await expectStill(page, false);
  await expect(page.locator("#battle")).toContainText("First wave of 2");
  expect(problems).toEqual([]);
});

test("leaving asks once more, and leads to the start screen", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 200);
  await page.keyboard.press("Escape");
  await page.keyboard.press("KeyL");
  await expect(menu(page)).toContainText("Really leave?");
  await page.keyboard.press("KeyL");
  await expect(body(page)).toHaveAttribute("data-where", "start");
  await expect(page.locator('.start .name[aria-pressed="true"]')).toHaveText("Sandbox");
  await expect(body(page)).not.toHaveClass(/covered/);
  expect(await tick(page)).toBe(0);
  await expectStill(page, true);
  expect(new URL(page.url()).search, "loading the page again shows it again").toBe("");
  await page.keyboard.press("Enter");
  await expect(body(page)).toHaveAttribute("data-where", "battle");
  await expectStill(page, false);
  expect(problems).toEqual([]);
});

test("the mouse does nothing on the field beside the settings", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.select([0]));
  const orders = () => page.evaluate(() => window.rts?.replay());
  const before = await orders();
  await page.keyboard.press("KeyK");
  await expect(body(page)).toHaveAttribute("data-where", "settings");
  // The buttons at the lower edge can still be seen. On one of them, and between them and the map.
  await expect(page.locator(".bench")).toBeVisible();
  for (const x of [800, 1250]) {
    await page.mouse.move(x, 850);
    await page.waitForTimeout(100);
    await expect.soft(page.locator("#sign")).toBeHidden({ timeout: 1000 });
    await page.mouse.click(x, 850, { button: "right" });
    await page.mouse.click(x, 850);
  }
  await page.keyboard.press("Escape");
  await expect(body(page)).toHaveAttribute("data-where", "battle");
  expect.soft(await selected(page)).toEqual([0]);
  expect(await orders()).toBe(before);
  expect(problems).toEqual([]);
});

test("the menu can be used with the keyboard alone", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  await page.keyboard.press("Escape");
  const name = () => page.evaluate(() => document.activeElement?.textContent);
  await page.keyboard.press("ArrowDown");
  expect(await name()).toContain("Go on");
  await page.keyboard.press("ArrowRight");
  expect(await name()).toContain("Start again");
  await page.keyboard.press("Tab");
  expect(await name()).toContain("Settings and keys");
  // Space presses a button here, although it is the key for a pause.
  await page.keyboard.press("Space");
  await expect(body(page)).toHaveAttribute("data-where", "settings");
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeVisible();
});

test("the end of a battle leads to the start screen without a question", async ({ page }) => {
  const problems = await openAt(page, "skirmish", 0);
  await page.evaluate(async () => {
    await window.rts?.command(0, { move: { units: [0, 1], to_cm: [1000, 12000] } });
    await window.rts?.step(630);
  });
  const outcome = page.getByRole("dialog", { name: "You lost the post" });
  await expect(outcome).toBeVisible();
  // The settings can be opened over it, and then have the keyboard to themselves.
  await page.keyboard.press("KeyK");
  await expect(body(page)).toHaveAttribute("data-where", "settings");
  const over = await tick(page);
  await page.keyboard.press("KeyL");
  await page.keyboard.press("KeyR");
  await page.waitForTimeout(500);
  await expect(body(page)).toHaveAttribute("data-where", "settings");
  expect(await tick(page)).toBe(over);
  await page.keyboard.press("Escape");
  await expect(body(page)).toHaveAttribute("data-where", "battle");
  await expect(outcome).toBeVisible();
  // Whoever looks at the field first gets there through the menu.
  await page.keyboard.press("Escape");
  await expect(outcome).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toContainText("The battle is over.");
  await page.keyboard.press("KeyL");
  await expect(body(page)).toHaveAttribute("data-where", "start");

  await openAt(page, "skirmish", 0);
  await page.evaluate(async () => {
    await window.rts?.command(0, { move: { units: [0, 1], to_cm: [1000, 12000] } });
    await window.rts?.step(630);
  });
  await expect(outcome).toBeVisible();
  await page.keyboard.press("KeyL");
  await expect(outcome).toBeHidden();
  await expect(body(page)).toHaveAttribute("data-where", "start");
  // It is not one of those that are offered.
  await expect(page.locator('.start .name[aria-pressed="true"]')).toHaveText("Hold the gap");
  expect(problems).toEqual([]);
});
