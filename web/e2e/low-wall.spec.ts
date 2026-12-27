import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const heightAt = (page: Page, x: number, z: number) =>
  page.evaluate(([x, z]) => window.rts?.heightAt(x, z), [x, z] as const);
const cost = (page: Page) =>
  page.evaluate(async () => {
    await window.rts?.rendered();
    return window.rts?.cost() ?? { triangles: 0, programs: 0 };
  });

/** The wall in `wall-flattened` runs from west to east here. */
const [WALL_Z, TANK_X, CAR_X] = [64.5, 70.5, 58.5];

test("a low wall grows, stands there, and is flat where a tank was", async ({ page }, info) => {
  const problems = await openAt(page, "wall-flattened", 5, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 64, z: 65, distance: 34 }));
  const before = await cost(page);
  expect(await heightAt(page, 64, WALL_Z)).toBe(0);

  await step(page, 150);
  await page.screenshot({ path: info.outputPath("laying.png") });
  const heights = await page.evaluate(
    (z) => Array.from({ length: 27 }, (_, i) => window.rts?.heightAt(50.5 + i, z) ?? 0),
    WALL_Z,
  );
  expect(Math.max(...heights)).toBeGreaterThan(0.8);
  expect(Math.min(...heights), "it is not finished yet").toBe(0);

  await step(page, 640);
  const laid = await cost(page);
  // About 400 sacks, in the picture and in the shadow.
  expect(laid.triangles - before.triangles).toBeGreaterThan(15_000);
  for (const x of [51, 64, TANK_X, 77])
    expect(await heightAt(page, x, WALL_Z)).toBeGreaterThan(0.8);
  expect(await heightAt(page, 64, WALL_Z + 0.6), "beside it").toBe(0);
  await page.screenshot({ path: info.outputPath("laid.png") });

  await step(page, 500);
  await page.screenshot({ path: info.outputPath("flattened.png") });
  expect(await heightAt(page, TANK_X, WALL_Z)).toBe(0);
  expect(await heightAt(page, CAR_X, WALL_Z)).toBeGreaterThan(0.8);
  expect((await cost(page)).programs, "a shader was compiled").toBe(before.programs);
  expect(problems).toEqual([]);
});

test("soldiers kneel behind a low wall to shoot over it", async ({ page }, info) => {
  const problems = await openAt(page, "outnumbered-wall", 740, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 128, distance: 16, heading: 40 }));
  const { programs } = await cost(page);
  await page.evaluate(() => window.rts?.resume());
  const defenders = () =>
    page.evaluate(() => window.rts?.state().entities.filter(({ owner }) => owner === 0) ?? []);
  const over = async () => {
    const all = await defenders();
    expect(all.map(({ doing }) => doing)).not.toContain("prone");
    return all.filter(({ doing }) => doing === "over");
  };
  await expect.poll(async () => (await over()).length, { timeout: 20_000 }).toBeGreaterThan(1);
  await page.waitForTimeout(600);
  await page.evaluate(() => window.rts?.pause());
  await page.screenshot({ path: info.outputPath("kneeling.png") });
  for (const { muzzle, z = 0 } of await over()) {
    // They are at the wall, and the muzzle is above the sandbags.
    expect(z).toBeLessThan(130);
    expect(muzzle.y).toBeGreaterThan(0.9);
  }
  expect((await cost(page)).programs, "a shader was compiled").toBe(programs);
  expect(problems).toEqual([]);
});
