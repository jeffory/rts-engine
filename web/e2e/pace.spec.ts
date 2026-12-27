import { expect, type Page, test } from "@playwright/test";
import { open, openAt, placeBunker } from "./battle.ts";

const tick = (page: Page) => page.evaluate(() => window.rts?.state().tick ?? -1);
const sign = (page: Page) => page.locator(".paused");
const speed = (page: Page) => page.locator(".corner .pace .speed");

/** How many ticks go by in a second. */
async function rate(page: Page): Promise<number> {
  const [from, start] = [await tick(page), Date.now()];
  await page.waitForTimeout(2000);
  return ((await tick(page)) - from) / ((Date.now() - start) / 1000);
}

async function expectStill(page: Page, still: boolean): Promise<void> {
  await expect(sign(page)).toBeVisible({ visible: still });
  // What was under way when the key was pressed.
  await page.waitForTimeout(200);
  const before = await tick(page);
  await page.waitForTimeout(500);
  if (still) expect(await tick(page)).toBe(before);
  else expect(await tick(page)).toBeGreaterThan(before);
}

const unitOf = (page: Page, kind: string) =>
  page.evaluate(
    (kind) =>
      window.rts?.state().entities.find((e) => e.owner === 0 && e.kind === kind)?.unit ?? -1,
    kind,
  );

test("Space pauses the battle and lets it go on", async ({ page }) => {
  const problems = await open(page, "sandbox");
  await expectStill(page, false);
  await page.keyboard.press("Space");
  await expectStill(page, true);

  const x = () => page.evaluate(() => window.rts?.camera({}).x ?? 0);
  const before = await x();
  await page.keyboard.down("KeyD");
  await page.waitForTimeout(300);
  await page.keyboard.up("KeyD");
  expect(await x()).toBeGreaterThan(before + 1);

  await page.keyboard.press("Space");
  await expectStill(page, false);
  // A button that has the focus does not take the key. It has Enter.
  const menu = page.getByRole("dialog", { name: "Menu" });
  await page.getByRole("button", { name: "Menu" }).focus();
  await page.keyboard.press("Space");
  await expectStill(page, true);
  await expect(menu).toBeHidden();
  await page.keyboard.press("Enter");
  // It says so itself, in the place of the sign.
  await expect(menu).toContainText("The battle stands still.");
  await expect(sign(page)).toBeHidden();
  const stopped = await tick(page);
  await page.waitForTimeout(400);
  expect(await tick(page)).toBe(stopped);

  // A pause ends with the battle that it was for.
  await page.keyboard.press("KeyR");
  await page.keyboard.press("KeyR");
  await page.waitForFunction(() => window.rts?.begun());
  await expectStill(page, false);
  await page.keyboard.press("Space");
  await expectStill(page, true);
  await page.keyboard.press("Space");
  await expectStill(page, false);
  expect(problems).toEqual([]);
});

test("orders that are given during a pause show at once", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 168, distance: 90, heading: 0 }));
  await page.waitForTimeout(300);
  const [before, hash] = [await tick(page), await page.evaluate(() => window.rts?.hash())];
  const unit = await unitOf(page, "rifle_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), unit);
  const end = () =>
    page.evaluate(
      async (unit) => (await window.rts?.routes([unit]))?.[0]?.points.at(-1) ?? [0, 0],
      unit,
    );
  const away = async (x: number, y: number) => {
    const at = await page.evaluate(([x, y]) => window.rts?.groundAt(x, y), [x, y] as const);
    const [endX = 0, endZ = 0] = await end();
    return Math.hypot(endX - (at?.x ?? 0), endZ - (at?.z ?? 0));
  };
  await page.mouse.click(800, 220, { button: "right" });
  await expect.poll(() => away(800, 220)).toBeLessThan(4);
  await expect(page.locator("#selection .facts")).toContainText("Moving");
  await page.keyboard.down("Shift");
  await page.mouse.click(420, 240, { button: "right" });
  await page.keyboard.up("Shift");
  await expect.poll(() => away(420, 240)).toBeLessThan(4);

  const engineers = await unitOf(page, "engineer_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), engineers);
  await page.keyboard.press("KeyT");
  await page.mouse.click(700, 420);
  await page.mouse.click(860, 420);
  // It digs only what it has shown.
  await page.waitForTimeout(300);
  await page.keyboard.press("Enter");
  await expect.poll(() => page.evaluate(() => window.rts?.trenches().length)).toBe(1);
  await placeBunker(page);
  await page.mouse.move(1000, 330);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  const known = await page.evaluate(() => window.rts?.structures().length ?? 0);
  await page.mouse.down();
  await page.mouse.move(1000, 260, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.rts?.structures().length)).toBe(known + 1);
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("ordered-while-paused.png") });

  // The battle itself knows nothing of all that before it goes on.
  expect(await tick(page)).toBe(before);
  expect(await page.evaluate(() => window.rts?.hash())).toBe(hash);
  await page.keyboard.press("Space");
  await expect.poll(() => tick(page)).toBeGreaterThan(before + 20);
  expect(await page.evaluate(() => window.rts?.trenches().length)).toBe(1);
  expect(await page.evaluate(() => window.rts?.structures().length)).toBe(known + 1);
  expect(problems).toEqual([]);
});

test("the battle goes faster and slower, and says so", async ({ page }) => {
  const problems = await open(page, "sandbox");
  await expect(speed(page)).toBeHidden();
  await page.keyboard.press("=");
  await expect(speed(page)).toHaveText("2×");
  expect(await rate(page)).toBeGreaterThan(30);
  await page.keyboard.press("-");
  await expect(speed(page)).toBeHidden();
  await page.keyboard.press("-");
  await expect(speed(page)).toHaveText("½×");
  await page.keyboard.press("-");
  await expect(page.locator(".corner").getByRole("button", { name: "Slower" })).toBeDisabled();
  expect(await rate(page)).toBeLessThan(13);

  // A pause changes nothing about it.
  await page.keyboard.press("Space");
  await expectStill(page, true);
  await expect(speed(page)).toHaveText("½×");
  await speed(page).click();
  await expect(speed(page)).toBeHidden();
  await expectStill(page, true);

  // Everything can be done with the mouse as well.
  await page.keyboard.press("KeyK");
  const settings = page.getByRole("region", { name: "Settings" });
  const paused = settings.getByRole("button", { name: "Paused" });
  await expect(paused).toHaveAttribute("aria-pressed", "true");
  await settings.getByRole("button", { name: "2×" }).click();
  await paused.click();
  await settings.getByRole("button", { name: "Back to the battle" }).click();
  await expect(speed(page)).toHaveText("2×");
  await expectStill(page, false);
  expect(problems).toEqual([]);
});

test("a battle that nobody can see waits for the player", async ({ page }) => {
  const problems = await open(page, "sandbox");
  const hide = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await expectStill(page, false);
  await hide(true);
  await expectStill(page, true);
  await hide(false);
  await expectStill(page, true);
  await page.keyboard.press("Space");
  await expectStill(page, false);
  expect(problems).toEqual([]);
});

test("nothing moves in the picture during a pause", async ({ page }) => {
  const problems = await openAt(page, "skirmish", 500);
  await page.evaluate(() => window.rts?.resume());
  await page.waitForTimeout(3000);
  await page.keyboard.press("Space");
  await page.addStyleTag({ content: "#dev { display: none }" });
  await page.waitForTimeout(800);
  const first = await page.screenshot();
  await page.waitForTimeout(1200);
  expect((await page.screenshot()).equals(first)).toBe(true);
  expect(problems).toEqual([]);
});
