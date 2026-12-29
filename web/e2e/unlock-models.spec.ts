/** The models of the larder and the crusher: how they come up, move and fall. */

import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { step, units, withMore } from "./match.ts";

const SIDES = [
  {
    match: "match-regulars",
    file: "match-regulars",
    before: "nest",
    building: "larder",
    builder: "brood_carrier",
    parts: 17,
  },
  {
    match: "match-swarm:guild,swarm",
    file: "match-swarm",
    before: "conversion_yard",
    building: "crusher",
    builder: "rigger_team",
    parts: 29,
  },
] as const;

const shown = (page: Page, kind: string) =>
  page.evaluate((kind) => window.rts?.buildings().find((one) => one.kind === kind), kind);
const programs = (page: Page) => page.evaluate(() => window.rts?.cost().programs);

for (const { match, file, before, building, builder, parts } of SIDES) {
  test(`a ${building} comes up bit by bit`, async ({ page }, info) => {
    test.slow();
    const needed = [96, 160].map((x) => ({ player: 0, kind: before, at: [x, 232] as const }));
    await withMore(page, file, [], needed, { led: false });
    const problems = await openAt(page, match, 1);
    const compiled = await programs(page);
    await page.evaluate(() => window.rts?.camera({ x: 128, z: 204, distance: 40, heading: 0 }));
    await page.evaluate(
      ([units, kind]) =>
        window.rts?.command(0, {
          build: { units, kind, at_cm: [12_800, 20_400], towards_cm: [12_800, 0] },
        }),
      [await units(page, builder), building] as const,
    );
    const seen: number[] = [];
    let turned = 0;
    for (let i = 0; i < 120 && (seen.at(-1) ?? 0) < 1; i++) {
      await step(page, 1);
      const now = await shown(page, building);
      const grown = now?.grown ?? 0;
      if (grown < 0.9) turned = now?.turned ?? 0;
      if (Math.floor(5 * grown) > Math.floor(5 * (seen.at(-1) ?? 0))) {
        await page.screenshot({ path: info.outputPath(`${Math.round(100 * grown)}.png`) });
      }
      if (seen.length === 0 || grown > (seen.at(-1) ?? 0)) seen.push(grown);
    }
    expect(seen.at(-1)).toBe(1);
    expect(seen.length).toBeGreaterThan(10);
    // No machine runs before it is finished, and from then on it always does.
    expect(turned).toBeLessThan(1);
    const whole = (await shown(page, building))?.turned ?? 0;
    await step(page, 2);
    expect((await shown(page, building))?.turned).toBeGreaterThan(whole + 1.5);
    expect(await programs(page)).toBe(compiled);
    expect(problems).toEqual([]);
  });

  test(`a ${building} loses parts, and falls into a heap that stays`, async ({ page }, info) => {
    test.slow();
    const tanks = Array.from({ length: 4 }, (_, i) => {
      return { player: 1, kind: "heavy_vehicle", at: [116 + 8 * i, 168] as const };
    });
    const target = [{ player: 0, kind: building, at: [128, 204] as const }];
    await withMore(page, file, tanks, target, { led: false });
    const problems = await openAt(page, match, 1);
    const compiled = await programs(page);
    await page.evaluate(() => window.rts?.camera({ x: 128, z: 202, distance: 45, heading: 0 }));
    await page.evaluate(() => {
      const tanks = window.rts?.state().entities.filter((e) => e.kind === "heavy_vehicle") ?? [];
      const units = [...new Set(tanks.map((e) => e.unit ?? -1))];
      return window.rts?.command(1, { fire_at: { units, at_cm: [12_800, 20_400] } });
    });
    let hurt = 0;
    for (let i = 0; i < 200 && (await shown(page, building))?.ruined === 0; i++) {
      await step(page, 0.4);
      const now = await shown(page, building);
      if (now?.ruined !== 0) break;
      if (hurt < parts / 4 && now.fallen >= parts / 4) {
        await page.screenshot({ path: info.outputPath("hurt.png") });
      }
      hurt = Math.max(hurt, now.fallen);
    }
    expect(hurt).toBeGreaterThan(3);
    await step(page, 0.8);
    await page.screenshot({ path: info.outputPath("falls.png") });
    await step(page, 6);
    expect(await shown(page, building)).toMatchObject({ ruined: 1, fallen: parts });
    await page.screenshot({ path: info.outputPath("ruin.png") });
    expect(await programs(page)).toBe(compiled);
    expect(problems).toEqual([]);
  });
}
