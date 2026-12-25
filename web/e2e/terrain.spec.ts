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
  await page.selectOption("select[name=drop]", "mortar");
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

test("units of either side can be dropped, and creatures attack", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.camera({ x: 100, z: 190, distance: 80, heading: 0 }));
  await page.waitForTimeout(700);
  const drop = async (what: string, x: number, z: number) => {
    await page.selectOption("select[name=drop]", what);
    // The keys give orders again at once.
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("BODY");
    const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
    await page.mouse.click(at?.x ?? 0, at?.y ?? 0);
  };
  const step = (ticks: number) =>
    page.evaluate(async (ticks) => {
      await window.rts?.step(ticks);
      await window.rts?.rendered();
    }, ticks);
  const count = (kind: string, owner: number) =>
    page.evaluate(
      ([kind, owner]) =>
        window.rts?.state().entities.filter((e) => e.kind === kind && e.owner === owner) ?? [],
      [kind, owner] as const,
    );
  const tanks = (await count("heavy_vehicle", 0)).length;
  await drop("Enemy carver_pack", 100, 212);
  await drop("Own heavy_vehicle", 80, 195);
  await expect(page.locator("select[name=drop] option:checked")).toHaveText("Own heavy vehicle");
  await step(1);
  const pack = await count("carver_pack", 1);
  expect(pack).toHaveLength(12);
  expect(await count("heavy_vehicle", 0)).toHaveLength(tanks + 1);
  await page.screenshot({ path: info.outputPath("dropped.png") });

  await step(50);
  await page.screenshot({ path: info.outputPath("attacking.png") });
  const middle = (of: typeof pack) => of.reduce((sum, { z = 0 }) => sum + z, 0) / of.length;
  expect(middle(await count("carver_pack", 1))).toBeLessThan(middle(pack) - 8);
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

test("nothing that turns up during a battle needs a new shader", async ({ page }) => {
  // Compiling one takes longer than a frame. This map starts without trenches.
  await openAt(page, "digging", 1);
  const look = async (x: number, z: number) => {
    await page.evaluate(([x, z]) => window.rts?.camera({ x, z, distance: 70 }), [x, z] as const);
    await page.waitForTimeout(500);
    return page.evaluate(() => window.rts?.cost().programs);
  };
  // This overlay is for developers, and may compile its shader on first use.
  await page.evaluate(() => window.rts?.show("rebuilt_chunks", true));
  const before = await look(225, 225);
  expect(before).toBeGreaterThan(0);
  await page.evaluate(async () => {
    const units = window.rts?.state().entities.map((e) => e.unit ?? 0) ?? [];
    window.rts?.select([...new Set(units)]);
    window.rts?.show("routes", true);
    await window.rts?.step(200);
    await window.rts?.rendered();
  });
  // The half-dug trench with its outline, then the vehicles on their way.
  expect(await look(80, 126)).toBe(before);
  expect(await look(80, 60)).toBe(before);
});

test("keys and wheel move the camera", async ({ page }) => {
  await openAt(page, "sandbox", 0);
  const start = await pose(page);
  for (const [key, axis, way] of [
    ["ArrowRight", "x", 1],
    ["KeyD", "x", 1],
    ["KeyA", "x", -1],
    ["KeyW", "z", -1],
    ["KeyS", "z", 1],
  ] as const) {
    const before = await pose(page);
    await page.keyboard.down(key);
    await page.waitForTimeout(400);
    await page.keyboard.up(key);
    await page.waitForTimeout(400);
    const after = await pose(page);
    const other = axis === "x" ? "z" : "x";
    expect(way * ((after?.[axis] ?? 0) - (before?.[axis] ?? 0)), key).toBeGreaterThan(5);
    expect(after?.[other], key).toBeCloseTo(before?.[other] ?? 0, 1);
  }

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
