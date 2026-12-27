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
/** The button for changing a key on the page with the settings. */
const keyFor = (page: Page, name: string) =>
  page.locator(".settings .key").and(page.getByRole("button", { name: `${name}: ` }));
const heading = (page: Page) => page.evaluate(() => window.rts?.camera({}).heading ?? 0);

test("keys that were changed work, and are named wherever one is named", async ({ page }, info) => {
  await remember(
    page,
    "keys",
    JSON.stringify({
      attack: "Semicolon",
      idle: "Slash",
      view1: "KeyT",
      trench: "KeyU",
      sound: "F",
    }),
  );
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(async () => {
    window.rts?.select([0]);
    await window.rts?.rendered();
  });
  const attack = page.getByRole("button", { name: "Attack-move" });
  await expect(attack.locator("kbd")).toHaveText(";");
  await press(page, "KeyF");
  await expect(attack).toHaveAttribute("aria-pressed", "false");
  await press(page, "Semicolon");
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
  await expect(keyFor(page, "Attack-move")).toHaveText(";");
  await expect(keyFor(page, "Plan a trench")).toHaveText("U");
  await expect(keyFor(page, "Stop")).toHaveText("X");
  await expect(page.locator(".settings .changed")).toHaveText(
    "Changed: First saved view, Attack-move, Idle engineers, Plan a trench",
  );
  expect(problems).toEqual([]);
});

test("every key can be changed, and one that is taken is pointed out", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(async () => {
    window.rts?.select([0]);
    await window.rts?.rendered();
  });
  const settings = page.getByRole("region", { name: "Settings" });
  const says = settings.locator(".changed");
  await press(page, "KeyK");
  await expect(settings).toBeVisible();
  await keyFor(page, "Attack-move").click();
  await expect(settings).toContainText("Attack-move: press the new key");
  // Not these.
  for (const [key, why] of [
    ["Digit3", "always the groups"],
    ["ArrowUp", "always move the camera"],
    ["Control", "belong to the browser"],
    ["F5", "belong to the browser"],
  ] as const) {
    await press(page, key);
    await expect(settings.locator(".why"), key).toContainText(why);
  }
  await press(page, "Semicolon");
  await expect(keyFor(page, "Attack-move")).toHaveText(";");
  await expect(says).toHaveText("Attack-move is now on ;.");
  // Nobody is asked anything any more.
  await expect(settings.locator(".ask")).toBeHidden();
  // The buttons for orders show it at once.
  await expect(page.locator(".order", { hasText: "Attack-move" }).locator("kbd")).toHaveText(";");

  await keyFor(page, "Fire or grenade at a place").click();
  await press(page, "KeyX");
  await expect(settings.locator(".ask")).toContainText("X is taken: Stop");
  await expect(settings.locator(".ask")).toContainText(
    "Fire or grenade at a place would get X, and Stop Z.",
  );
  await page.screenshot({ path: info.outputPath("taken.png") });
  // It leaves the row that it is about in sight.
  const ask = await settings.locator(".ask").boundingBox();
  const held = await keyFor(page, "Stop").boundingBox();
  const [top, bottom] = [ask?.y ?? 0, (ask?.y ?? 0) + (ask?.height ?? 0)];
  expect((held?.y ?? 0) + (held?.height ?? 0) <= top || (held?.y ?? 0) >= bottom).toBe(true);
  await press(page, "Escape");
  await expect(keyFor(page, "Fire or grenade at a place")).toHaveText("Z");
  await keyFor(page, "Fire or grenade at a place").click();
  await press(page, "KeyX");
  await press(page, "Enter");
  await expect(keyFor(page, "Fire or grenade at a place")).toHaveText("X");
  await expect(keyFor(page, "Stop")).toHaveText("Z");
  await expect(says).toHaveText("Fire or grenade at a place is now on X, and Stop is now on Z.");
  await settings.getByRole("button", { name: "Undo" }).click();
  await expect(keyFor(page, "Stop")).toHaveText("X");
  await expect(says).toHaveText("Changed: Attack-move");

  await press(page, "Escape");
  await press(page, "Semicolon");
  await expect(page.getByRole("button", { name: "Attack-move" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // They are still there when the page is loaded again.
  await openAt(page, "sandbox", 1);
  await press(page, "KeyK");
  await expect(keyFor(page, "Attack-move")).toHaveText(";");
  await settings.getByRole("button", { name: "Original keys" }).click();
  await expect(keyFor(page, "Attack-move")).toHaveText("F");
  await openAt(page, "sandbox", 1);
  await press(page, "KeyK");
  await expect(keyFor(page, "Attack-move")).toHaveText("F");
  expect(problems).toEqual([]);
});

test("the speed of the camera and the edges of the screen are up to the player", async ({
  page,
}) => {
  const problems = await openAt(page, "sandbox", 1);
  const way = async () => {
    await page.evaluate(() => window.rts?.camera({ x: 100, z: 160, distance: 60, heading: 0 }));
    await page.keyboard.down("KeyD");
    await page.waitForTimeout(500);
    await page.keyboard.up("KeyD");
    await page.waitForTimeout(400);
    return (await page.evaluate(() => window.rts?.camera({}).x ?? 0)) - 100;
  };
  const edge = async () => {
    await page.evaluate(() => window.rts?.camera({ x: 100, z: 160, distance: 60, heading: 0 }));
    await page.mouse.move(800, 300);
    await page.mouse.move(1597, 300);
    await page.waitForTimeout(400);
    await page.mouse.move(800, 300);
    return (await page.evaluate(() => window.rts?.camera({}).x ?? 0)) - 100;
  };
  const usual = await way();
  expect(await edge()).toBeGreaterThan(3);
  await press(page, "KeyK");
  const slider = page.getByRole("slider", { name: "Speed of the camera" });
  await slider.fill("50");
  await expect(page.locator(".setting.speed output")).toHaveText("50%");
  // The camera shows it, and is back in its place afterwards.
  await expect(page.locator("body")).toHaveClass(/trying/);
  await expect(page.locator("body")).not.toHaveClass(/trying/);
  await page.locator(".setting", { hasText: "Screen edges" }).getByText("Off").click();
  await press(page, "Escape");
  await openAt(page, "sandbox", 1);
  const slower = await way();
  expect(slower / usual).toBeGreaterThan(0.35);
  expect(slower / usual).toBeLessThan(0.65);
  expect(await edge()).toBe(0);
  expect(problems).toEqual([]);
});

test("a memory full of nonsense does not keep a battle from starting", async ({ page }) => {
  await remember(page, "keys", '{"turnLeft":"Digit3","turnRight":{},"nobody":"Semicolon"');
  await remember(page, "printed", "[7]");
  await remember(page, "sound", "loud");
  await remember(page, "camera", '{"speed":"fast","edges":7,"from":2024}');
  const problems = await openAt(page, "sandbox", 1);
  const before = await heading(page);
  await page.keyboard.down("KeyE");
  await expect.poll(() => heading(page)).not.toBe(before);
  await page.keyboard.up("KeyE");
  await press(page, "KeyK");
  await expect(page.locator(".setting.speed output")).toHaveText("100%");
  // The start screen is there as well.
  await page.goto("/");
  await expect(page.locator("body")).toHaveAttribute("data-where", "start");
  await expect(page.locator("body")).not.toHaveClass(/covered/);
  await page.keyboard.press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-where", "battle");
  expect(problems).toEqual([]);
});
