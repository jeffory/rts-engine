/**
 * The models of the delver and of the tunnel mouth: how it is dug and opened from
 * below, how creatures go through, and how it breaks and falls in.
 */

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

test("a mouth opens from below, and creatures sink into one and climb out", async ({
  page,
}, info) => {
  test.setTimeout(180_000);
  const more = [
    { player: 0, kind: "delver", at: [112, 206] as const },
    { player: 0, kind: "breaker", at: [96, 198] as const },
    { player: 0, kind: "slinger", at: [106, 196] as const },
  ];
  const first = [{ player: 0, kind: "tunnel_mouth", at: [100, 212] as const }];
  await withMore(page, MATCH, more, first, { led: false });
  const problems = await openAt(page, MATCH, 1);
  const compiled = await programs(page);
  const look = (x: number, z: number) =>
    page.evaluate((to) => window.rts?.camera(to), { x, z, distance: 34, heading: 0 });
  const tunnels = () => page.evaluate(() => window.rts?.tunnels());
  const second = () =>
    page.evaluate(() => {
      const all = window.rts?.structures().filter(({ owner, x }) => owner === 0 && x < 80) ?? [];
      const drawn = window.rts?.buildings().filter(({ kind }) => kind === "tunnel_mouth");
      const [one] = all;
      return one && { ...one, grown: drawn?.at(-1)?.grown };
    });
  const [delver = -1] = await units(page, "delver");
  await page.evaluate(
    (unit) =>
      window.rts?.command(0, {
        build: {
          units: [unit],
          kind: "tunnel_mouth",
          at_cm: [6200, 17_000],
          towards_cm: [6200, 21_000],
        },
      }),
    delver,
  );
  await look(100, 208);
  let wentIn = 0;
  for (let i = 0; i < 80 && wentIn === 0; i++) {
    await step(page, 0.1);
    wentIn = (await tunnels())?.goingIn ?? 0;
  }
  expect(wentIn).toBe(1);
  await step(page, 0.4);
  await page.screenshot({ path: info.outputPath("goes-in.png") });

  // Until it has got there nothing is seen but the outline.
  await look(62, 172);
  await step(page, 2);
  expect(await second()).toMatchObject({ health: 0, grown: 0, finished: false });
  expect((await tunnels())?.opening).toEqual([]);
  await page.screenshot({ path: info.outputPath("not-begun.png") });
  let shots = 0;
  let [below, climbed] = [false, 0];
  for (let i = 0; i < 160 && climbed === 0; i++) {
    await step(page, 0.25);
    const [now, there] = [await tunnels(), await second()];
    if (!there?.finished && there && now?.opening.includes(there.id)) below = true;
    if ((there?.grown ?? 0) > 0.05 + 0.17 * shots) {
      await page.screenshot({ path: info.outputPath(`opens-${shots++}.png`) });
    }
    climbed = now?.climbing ?? 0;
  }
  expect(below).toBe(true);
  expect(climbed).toBe(1);
  expect(await second()).toMatchObject({ finished: true });
  await step(page, 0.3);
  await page.screenshot({ path: info.outputPath("climbs-out.png") });
  await step(page, 2);
  expect(await tunnels()).toEqual({ opening: [], goingIn: 0, climbing: 0 });

  const passing = [...(await units(page, "breaker")), ...(await units(page, "slinger"))];
  await page.evaluate(
    ([units, structure]) => window.rts?.command(0, { enter: { units, structure } }),
    [passing, (await second())?.id ?? -1] as const,
  );
  let [goingIn, climbing] = [0, 0];
  for (let i = 0; i < 120 && climbing === 0; i++) {
    await step(page, 0.1);
    const now = await tunnels();
    [goingIn, climbing] = [Math.max(goingIn, now?.goingIn ?? 0), now?.climbing ?? 0];
  }
  expect(goingIn).toBeGreaterThan(0);
  expect(climbing).toBeGreaterThan(0);
  await step(page, 0.5);
  await page.screenshot({ path: info.outputPath("breaker-climbs-out.png") });
  expect(await programs(page)).toBe(compiled);
  expect(problems).toEqual([]);
});
