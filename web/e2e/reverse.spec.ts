import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const TANK = "heavy_vehicle";

/** Where our tank was and how high the ground, once a tick for so long or until it is there. */
async function follow(page: Page, order: object, most: number, until: number) {
  return page.evaluate(
    async ([order, most, until, kind]) => {
      const rts = window.rts;
      const tank = () => rts?.state().entities.find((e) => e.kind === kind && e.owner === 0);
      const { unit = -1 } = tank() ?? {};
      await rts?.command(0, { move: { units: [unit], ...order } } as never);
      const seen = [];
      for (let i = 0; i < most && (tank()?.z ?? 0) < until; i++) {
        await rts?.step(1);
        await rts?.rendered();
        const { x = 0, z = 0, facing = 0, rest } = tank() ?? {};
        const { y = Number.NaN, climb = Number.NaN } = rest ?? {};
        seen.push({ x, z, facing, y, climb, ground: rts?.heightAt(x, z) ?? 0 });
      }
      return seen;
    },
    [order, most, until, TANK] as const,
  );
}

test("a tank backs over a trench as it is drawn, with its front to the enemy", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(async (kind) => {
    const rts = window.rts;
    const tank = rts?.state().entities.find((e) => e.kind === kind && e.owner === 0);
    await rts?.command(0, { move: { units: [tank?.unit ?? -1], to_cm: [11200, 15000] } });
    await rts?.step(300);
    rts?.camera({ x: 112, z: 163, distance: 22, heading: 60, pitch: 14 });
    await rts?.rendered();
  }, TANK);
  await page.waitForTimeout(500);
  const back = { to_cm: [11200, 18800], towards_cm: [11200, 8000] };
  // From there on it is out of the picture, and nobody works out how it lies.
  const frames = await follow(page, back, 80, 176);
  await page.screenshot({ path: info.outputPath("backing.png") });
  frames.push(...(await follow(page, back, 200, 176)));
  let over = 0;
  for (const [i, { z, y, climb, facing, ground }] of frames.entries()) {
    const before = frames[i - 1];
    if (!before) continue;
    expect(Math.abs(facing), `${z}`).toBeLessThan(25);
    expect(z - before.z, `${z}`).toBeGreaterThan(-0.02);
    expect(Math.abs(y - before.y), `${z}`).toBeLessThan(0.15);
    expect(Math.abs(climb - before.climb), `${z}`).toBeLessThan(0.08);
    if (y - ground > 1.8) over++;
  }
  // It goes on to the end like that.
  const tank = await page.evaluate(async (kind) => {
    await window.rts?.step(150);
    await window.rts?.rendered();
    return window.rts?.state().entities.find((e) => e.kind === kind && e.owner === 0);
  }, TANK);
  expect(tank?.z).toBeGreaterThan(186);
  expect(Math.abs(tank?.facing ?? 180)).toBeLessThan(25);
  expect(over).toBeGreaterThan(8);
  expect(problems).toEqual([]);
});

test("a hit from behind or from the side is marked there", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  const shaders = await page.evaluate(() => window.rts?.cost().programs);
  // Three of them, or the tank gets the better of them before they hit.
  for (const [side, places, turn] of [
    ["back", [10600, 11200, 11800].map((x) => [x, 22400]), Math.PI],
    ["side", [18200, 18800, 19400].map((z) => [7800, z]), Math.PI / 2],
  ] as const) {
    await page.evaluate(() => window.rts?.load("sandbox"));
    await page.evaluate(
      async ([places, kind]) => {
        const rts = window.rts;
        for (const [x = 0, z = 0] of places) {
          await rts?.command(1, { spawn: { kind, at_cm: [x, z] } });
        }
        rts?.camera({ x: 112, z: 188, distance: 30 });
        await rts?.rendered();
      },
      [places, TANK] as const,
    );
    await page.waitForTimeout(500);
    const marks = () =>
      page.evaluate((kind) => {
        const tank = window.rts?.state().entities.find((e) => e.kind === kind && e.owner === 0);
        return window.rts?.weakHits().filter(({ entity }) => entity === tank?.id) ?? [];
      }, TANK);
    for (let i = 0; i < 300 && (await marks()).length === 0; i++) {
      await page.evaluate(async () => {
        await window.rts?.step(1);
        await window.rts?.rendered();
      });
    }
    expect((await marks())[0]).toMatchObject({ side });
    expect(Math.abs((await marks())[0]?.turn ?? 0)).toBeCloseTo(turn, 3);
    // Without the flash of the shell.
    await page.evaluate(async () => {
      await window.rts?.step(7);
      await window.rts?.rendered();
    });
    await page.screenshot({ path: info.outputPath(`${side}.png`) });
  }
  // Nothing had to be made ready for it.
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(shaders);
  expect(problems).toEqual([]);
});
