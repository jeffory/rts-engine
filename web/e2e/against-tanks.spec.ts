/** What each side has against tanks, and the guns that stand by themselves. */

import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";
import { step, units, withMore } from "./match.ts";

const order = (page: Page, name: string) => page.getByRole("button", { name });
const row = (page: Page) => page.getByRole("region", { name: "What to build" });

test("latchers climb on a tank, where they can be seen, selected and shot at", async ({
  page,
}, info) => {
  // The player has them here, and nobody helps the tank.
  const problems = await openAt(page, "tank-boarded", 100, { fog: false });
  const riders = () =>
    page.evaluate(() => {
      const all = window.rts?.state().entities ?? [];
      const tank = all.find((e) => e.kind === "heavy_vehicle");
      if (!tank) return undefined;
      const ground = window.rts?.heightAt(tank.x ?? 0, tank.z ?? 0) ?? 0;
      const drawn = all.flatMap((e) => (e.kind === "latcher_pack" && e.drawn ? [e.drawn] : []));
      const far = ({ x, z }: { x: number; z: number }) =>
        Math.hypot(x - (tank.x ?? 0), z - (tank.z ?? 0));
      return drawn.filter((at) => at.y - ground > 1 && far(at) < 3).length;
    });
  for (let i = 0; i < 60 && ((await riders()) ?? 9) < 3; i++) await step(page, 0.25);
  expect(await riders()).toBeGreaterThanOrEqual(3);
  await page.evaluate(() => {
    window.rts?.camera({ x: 128, z: 128, distance: 24 });
    window.rts?.select([0, 1]);
  });
  await cameraStill(page);
  await page.screenshot({ path: info.outputPath("boarded.png") });
  for (let i = 0; i < 80 && (await riders()) !== undefined; i++) await step(page, 0.5);
  expect(await riders()).toBeUndefined();
  // They are on the ground again.
  await step(page, 1);
  const aloft = await page.evaluate(
    () => window.rts?.state().entities.filter((e) => e.kind === "latcher_pack" && e.drawn).length,
  );
  expect(aloft).toBe(0);
  expect(problems).toEqual([]);
});

test("the launcher is with the missile team, and no longer with the engineers", async ({
  page,
}) => {
  const problems = await openAt(page, "hold-the-gap", 1);
  const [team] = await units(page, "missile_team");
  const [engineers] = await units(page, "engineer_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), team ?? -1);
  await expect(order(page, "Fire at a place")).toBeEnabled();
  await page.evaluate((unit) => window.rts?.select([unit]), engineers ?? -1);
  await expect(order(page, "Build")).toBeVisible();
  await expect(order(page, "Fire at a place")).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a gun pit can be built once there is a motor pool, and shoots at tanks by itself", async ({
  page,
}, info) => {
  const base = [
    { player: 0, kind: "barracks", at: [96, 232] as const },
    { player: 0, kind: "motor_pool", at: [160, 232] as const },
    { player: 0, kind: "gun_pit", at: [128, 204] as const },
  ];
  const tank = [{ player: 1, kind: "heavy_vehicle", at: [172, 192] as const }];
  await withMore(page, "match-swarm", tank, base, { led: false });
  const problems = await openAt(page, "match-swarm", 1, { fog: false });
  const [engineers] = await units(page, "engineer_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), engineers ?? -1);
  await page.keyboard.press("b");
  await row(page).getByRole("button", { name: "Defence" }).click();
  for (const name of ["Sentry gun", "Gun pit"])
    await expect(row(page).getByRole("button", { name: new RegExp(name) })).toBeEnabled();
  await page.keyboard.press("c");
  await page.mouse.move(420, 260);
  await expect.poll(() => page.evaluate(() => window.rts?.site() !== undefined)).toBe(true);
  await page.screenshot({ path: info.outputPath("pit.png") });
  const health = () =>
    page.evaluate(() => {
      const all = window.rts?.state().entities.filter((e) => e.kind === "heavy_vehicle") ?? [];
      return all[0]?.health ?? 0;
    });
  // The missile team comes into range later, and needs longer to set up.
  const before = await health();
  for (let i = 0; i < 10 && (await health()) === before; i++) await step(page, 0.5);
  expect(await health()).toBeLessThan(before);
  expect(problems).toEqual([]);
});
