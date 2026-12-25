import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const pose = (page: Page) => page.evaluate(() => window.rts?.camera({}) ?? null);

test("clicking the ground drops a shell there", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 0);
  const height = () =>
    page.evaluate(() => {
      const at = window.rts?.groundAt(900, 400);
      return at ? { ...at, height: window.rts?.heightAt(at.x, at.z) ?? 0 } : null;
    });
  // The view keeps moving after a jump until the ground height has settled.
  await page.waitForTimeout(500);
  await page.selectOption("select[name=shell]", "mortar");
  const before = await height();
  await page.mouse.click(900, 400);
  await page.evaluate(async () => {
    await window.rts?.step(1);
    await window.rts?.rendered();
  });
  const after = await page.evaluate(([x, z]) => window.rts?.heightAt(x, z) ?? 0, [
    before?.x ?? 0,
    before?.z ?? 0,
  ] as const);
  expect((before?.height ?? 0) - after).toBeGreaterThan(0.6);
  expect(problems).toEqual([]);
});

test("a battle that is not a sandbox ignores clicks", async ({ page }) => {
  await openAt(page, "moving-dots", 0);
  const hash = () => page.evaluate(() => window.rts?.hash());
  const untouched = await page.evaluate(async () => {
    await window.rts?.step(1);
    const hash = await window.rts?.hash();
    await window.rts?.load("moving-dots");
    return hash;
  });
  await page.mouse.click(900, 400);
  await page.evaluate(() => window.rts?.step(1));
  expect(await hash()).toBe(untouched);
});

test("keys and wheel move the camera", async ({ page }) => {
  await openAt(page, "sandbox", 0);
  const start = await pose(page);
  await page.keyboard.down("ArrowRight");
  await page.waitForTimeout(400);
  await page.keyboard.up("ArrowRight");
  const panned = await pose(page);
  expect(panned?.x).toBeGreaterThan((start?.x ?? 0) + 5);
  expect(panned?.z).toBeCloseTo(start?.z ?? 0, 1);

  await page.mouse.move(800, 450);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(600);
  const zoomed = await pose(page);
  expect(zoomed?.distance).toBeLessThan((start?.distance ?? 0) * 0.75);
  expect(zoomed?.pitch).toBeLessThan(start?.pitch ?? 0);

  await page.keyboard.down("KeyE");
  await page.waitForTimeout(400);
  await page.keyboard.up("KeyE");
  expect((await pose(page))?.heading).toBeGreaterThan(15);
});

test("screenshots", async ({ page }, info) => {
  const problems = await openAt(page, "shelling", 0);
  const shot = async (name: string, view: Parameters<typeof look>[1]) => {
    await look(page, view);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
  };
  await shot("line", { x: 128, z: 150, distance: 118 });
  await shot("trench", { x: 118, z: 164, distance: 26 });
  await page.evaluate(() => window.rts?.step(130));
  await shot("craters", { x: 124, z: 172, distance: 58 });
  await shot("ridge", { x: 132, z: 100, distance: 80 });
  await page.evaluate(() => window.rts?.show("rebuilt_chunks", true));
  await shot("chunks", { x: 124, z: 172, distance: 118 });
  expect(problems).toEqual([]);
});

async function look(page: Page, view: { x: number; z: number; distance: number }): Promise<void> {
  await page.evaluate(async (view) => {
    window.rts?.camera(view);
    await window.rts?.rendered();
  }, view);
  // Ground height under the camera eases in.
  await page.waitForTimeout(500);
}
