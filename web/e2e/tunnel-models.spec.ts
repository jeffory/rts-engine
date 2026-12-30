/** The models of the delver and of the tunnel mouth: how it is dug, breaks and falls in. */

import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { step, units, withMore } from "./match.ts";

const MATCH = "match-regulars";
const BEFORE = [96, 160].map((x) => ({ player: 0, kind: "nest", at: [x, 232] as const }));
/** Five pairs of tusks. */
const PARTS = 10;

const mouth = (page: Page) =>
  page.evaluate(() => window.rts?.buildings().find(({ kind }) => kind === "tunnel_mouth"));
const programs = (page: Page) => page.evaluate(() => window.rts?.cost().programs);

test("a delver digs a tunnel mouth, which comes up bit by bit", async ({ page }, info) => {
  test.slow();
  const delver = { player: 0, kind: "delver", at: [128, 216] as const };
  await withMore(page, MATCH, [delver], BEFORE, { led: false });
  const problems = await openAt(page, MATCH, 1);
  const compiled = await programs(page);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 206, distance: 40, heading: 0 }));
  await page.evaluate(
    (units) =>
      window.rts?.command(0, {
        build: {
          units,
          kind: "tunnel_mouth",
          at_cm: [12_800, 20_400],
          towards_cm: [12_800, 25_000],
        },
      }),
    await units(page, "delver"),
  );
  const seen: number[] = [];
  for (let i = 0; i < 80 && (seen.at(-1) ?? 0) < 1; i++) {
    await step(page, 0.5);
    const grown = (await mouth(page))?.grown ?? 0;
    if (Math.floor(5 * grown) > Math.floor(5 * (seen.at(-1) ?? 0))) {
      await page.screenshot({ path: info.outputPath(`${Math.round(100 * grown)}.png`) });
    }
    if (grown > (seen.at(-1) ?? -1)) seen.push(grown);
  }
  expect(seen.at(-1)).toBe(1);
  expect(seen.length).toBeGreaterThan(10);
  expect(await units(page, "delver")).toHaveLength(1);
  expect(await programs(page)).toBe(compiled);
  expect(problems).toEqual([]);
});

test("a tunnel mouth loses tusks, and falls into a heap that stays", async ({ page }, info) => {
  test.slow();
  const tanks = Array.from({ length: 4 }, (_, i) => {
    return { player: 1, kind: "heavy_vehicle", at: [116 + 8 * i, 168] as const };
  });
  const target = [{ player: 0, kind: "tunnel_mouth", at: [128, 204] as const }];
  await withMore(page, MATCH, tanks, target, { led: false });
  const problems = await openAt(page, MATCH, 1);
  const compiled = await programs(page);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 202, distance: 45, heading: 0 }));
  await page.evaluate(() => {
    const tanks = window.rts?.state().entities.filter((e) => e.kind === "heavy_vehicle") ?? [];
    const units = [...new Set(tanks.map((e) => e.unit ?? -1))];
    return window.rts?.command(1, { fire_at: { units, at_cm: [12_800, 20_400] } });
  });
  let hurt = 0;
  for (let i = 0; i < 200; i++) {
    await step(page, 0.2);
    const now = await mouth(page);
    if (now?.ruined !== 0) break;
    hurt = Math.max(hurt, now.fallen);
  }
  expect(hurt).toBeGreaterThan(2);
  await step(page, 0.6);
  await page.screenshot({ path: info.outputPath("falls.png") });
  await step(page, 6);
  expect(await mouth(page)).toMatchObject({ ruined: 1, fallen: PARTS });
  await page.screenshot({ path: info.outputPath("ruin.png") });
  expect(await programs(page)).toBe(compiled);
  expect(problems).toEqual([]);
});
