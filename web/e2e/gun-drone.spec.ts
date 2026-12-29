/** The model of the gun drone: how it flies, shoots and is shot down. */

import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { step, units, withMore } from "./match.ts";

const at = (player: number, kind: string, x: number, z: number) => ({
  ...{ player, kind },
  at: [x, z] as const,
});
const programs = (page: Page) => page.evaluate(() => window.rts?.cost().programs);

/** Every drone that is in the air, with the height of its last gun over the ground. */
const flying = (page: Page) =>
  page.evaluate(() =>
    (window.rts?.state().entities ?? [])
      .filter(({ kind }) => kind === "gun_drone")
      .map(({ id = -1, x = 0, z = 0, doing, muzzle }) => {
        const ground = window.rts?.heightAt(x, z) ?? 0;
        const { x: gunX = 0, y = 0, z: gunZ = 0 } = muzzle;
        return { id, x, z, doing, high: y - ground, out: Math.hypot(gunX - x, gunZ - z) };
      }),
  );

test("gun drones fly, shoot from their guns, fall and lie on the ground", async ({
  page,
}, info) => {
  test.slow();
  const drones = [at(0, "gun_drone", 124, 206), at(0, "gun_drone", 134, 206)];
  const shooters = [116, 124, 132, 140].map((x) => at(1, "rifle_squad", x, 150));
  await withMore(page, "match-swarm", [...drones, ...shooters], [], { led: false });
  const problems = await openAt(page, "match-swarm:regulars,guild", 1, { fog: false });
  const camera = { x: 128, z: 196, distance: 34, heading: 0 };
  await page.evaluate((camera) => window.rts?.camera(camera), camera);
  await step(page, 1);
  const compiled = await programs(page);

  // They hang there, each a little higher or lower than the next one.
  const still = await flying(page);
  expect(still).toHaveLength(6);
  for (const { doing, high } of still) {
    expect(doing).toBe("hover");
    expect(high).toBeGreaterThan(2.6);
    expect(high).toBeLessThan(3.9);
  }
  await page.screenshot({ path: info.outputPath("hover.png") });

  // One can point at them where they are seen, and not only below.
  const [body] = await page.evaluate(() =>
    (window.rts?.bodies() ?? []).filter(({ owner }) => owner === 0),
  );
  const [first] = still;
  const below = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [
    first?.x ?? 0,
    first?.z ?? 0,
  ] as const);
  expect((below?.y ?? 0) - (body?.y ?? 0)).toBeGreaterThan(20);

  // What is said of a flight is over it, and not between it and the ground.
  await page.evaluate(
    (units) => window.rts?.select(units.slice(0, 1)),
    await units(page, "gun_drone"),
  );
  await step(page, 0.05);
  const over = await page.evaluate(() => {
    const [bar] = window.rts?.bars() ?? [];
    const flight = (window.rts?.bodies() ?? []).filter(({ unit }) => unit === bar?.unit);
    return flight.reduce((sum, { y }) => sum + y, 0) / flight.length - (bar?.y ?? 0);
  });
  expect(over).toBeGreaterThan(15);
  expect(over).toBeLessThan(60);

  await page.evaluate(
    (units) => window.rts?.command(0, { move: { units, to_cm: [12_800, 15_800], attack: true } }),
    await units(page, "gun_drone"),
  );
  const seen = new Set<string | undefined>();
  let shots = 0;
  let last = still;
  let dead: { x: number; y: number; z: number; age: number }[] = [];
  for (let i = 0; i < 160 && dead.length < 3; i++) {
    await step(page, 0.25);
    const now = await flying(page);
    for (const { doing, high, out } of now) {
      seen.add(doing);
      if (out === 0 || high > 20) continue;
      expect(high).toBeGreaterThan(1.8);
      // At the end of a barrel, and not in the middle.
      expect(out).toBeGreaterThan(0.6);
      expect(out).toBeLessThan(1.6);
      if (doing === "fire") shots++;
    }
    if (now.length > 0) last = now;
    const { x = 128, z = 196 } = last[0] ?? {};
    await page.evaluate((at) => window.rts?.camera(at), { ...camera, x, z: z - 4 });
    if (doingFire(now) && shots < 8) await page.screenshot({ path: info.outputPath("fire.png") });
    dead = await page.evaluate(() =>
      (window.rts?.fallen() ?? []).filter(({ model }) => model === "gun_drone"),
    );
  }
  expect(seen).toContain("fly");
  expect(shots).toBeGreaterThan(5);
  expect(dead.length).toBeGreaterThan(0);

  const [{ x, z } = { x: 0, z: 0 }] = dead;
  await page.evaluate((at) => window.rts?.camera(at), { x, z, distance: 16, heading: 0.4 });
  await step(page, 0.1);
  await page.screenshot({ path: info.outputPath("falls.png") });
  await step(page, 3);
  await page.screenshot({ path: info.outputPath("lies.png") });
  const lies = await page.evaluate(() =>
    (window.rts?.fallen() ?? [])
      .filter(({ model, age }) => model === "gun_drone" && age > 2)
      .map(({ x, y, z }) => y - (window.rts?.heightAt(x, z) ?? 0)),
  );
  expect(lies.length).toBeGreaterThan(0);
  // The middle of its ring. Whatever hangs in the air is higher.
  for (const high of lies) {
    expect(high).toBeGreaterThan(-0.2);
    expect(high).toBeLessThan(1);
  }
  expect(await programs(page)).toBe(compiled);
  expect(problems).toEqual([]);
});

const doingFire = (all: readonly { doing: string | undefined }[]) =>
  all.some(({ doing }) => doing === "fire");
