import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

/** In the scenario `bunkers-in-a-row` a squad of ours clears two, held by a squad each. */
const [FIRST, SECOND, OURS] = [0, 1, 2];
/** The first bunker, whose door is in the south. */
const BUNKER = { x: 128, z: 128 };

interface Now {
  tick: number;
  open: number[];
  furnished: number;
  grenades: number;
  /** What each of ours does about it, and how that looks. */
  roles: string[];
  doing: string[];
  held: number;
  /** How many of those who hold it cover their heads. */
  dazed: number;
}
const now = (page: Page) =>
  page.evaluate(
    ([ours, first]) => {
      const { tick, entities } = window.rts?.state() ?? { tick: 0, entities: [] };
      const indoors = window.rts?.indoors() ?? { open: [], furnished: 0, grenades: 0 };
      const us = entities.filter(({ unit }) => unit === ours);
      return {
        ...{ tick, ...indoors },
        roles: us.map(({ role }) => role ?? ""),
        doing: us.map(({ doing }) => doing ?? ""),
        held: entities.filter(({ unit }) => unit === first).length,
        dazed: entities.filter(({ unit, doing }) => unit === first && doing === "reel").length,
      } satisfies Now;
    },
    [OURS, FIRST] as const,
  );

/** Goes on tick by tick until something is so, and looks at everything on the way. */
async function until(
  page: Page,
  ticks: number,
  done: (now: Now) => boolean,
  each: (now: Now) => void = () => {},
): Promise<Now> {
  for (let i = 0; i < ticks; i++) {
    await page.evaluate(async () => {
      await window.rts?.step(1);
      await window.rts?.rendered();
    });
    const seen = await now(page);
    each(seen);
    if (done(seen)) return seen;
  }
  throw new Error(`not within ${ticks} ticks: ${JSON.stringify(await now(page))}`);
}
const programs = (page: Page) => page.evaluate(() => window.rts?.cost().programs);
const inside = ({ roles }: Now) => roles.filter((role) => role === "Inside").length;

async function battlefield(page: Page): Promise<string[]> {
  const problems = await openAt(page, "bunkers-in-a-row", 250);
  await page.evaluate(
    ({ x, z }) => window.rts?.camera({ x, z: z + 2, distance: 18, heading: 0, pitch: 45 }),
    BUNKER,
  );
  await cameraStill(page);
  return problems;
}

test("a squad throws a grenade in, goes in after it, and comes out when it is done", async ({
  page,
}, info) => {
  const problems = await battlefield(page);
  expect(await now(page)).toMatchObject({ open: [], furnished: 0, held: 8 });
  const shaders = await programs(page);

  let threw = false;
  const flies = await until(
    page,
    200,
    ({ grenades }) => grenades > 0,
    (seen) => {
      threw ||= seen.doing.includes("throw");
    },
  );
  expect(threw).toBe(true);
  // The roof is still there as it goes in.
  expect(flies.open).toEqual([]);
  await page.screenshot({ path: info.outputPath("thrown.png") });

  const first = await until(page, 100, (seen) => inside(seen) > 0);
  expect(first.grenades).toBe(0);
  const looks = await until(page, 30, ({ open }) => open.includes(FIRST));
  // Whoever is still on their feet cannot do anything.
  expect(looks.held).toBeLessThan(8);
  expect(looks.dazed).toBe(looks.held);
  let most = 0;
  await until(
    page,
    300,
    ({ held }) => held === 0,
    (seen) => {
      most = Math.max(most, inside(seen));
      if (inside(seen) > 0) expect(seen).toMatchObject({ open: [FIRST], furnished: 1 });
    },
  );
  expect(most).toBeGreaterThanOrEqual(3);
  await page.screenshot({ path: info.outputPath("cleared.png") });

  const out = await until(page, 200, (seen) => inside(seen) === 0);
  expect(out.roles).toHaveLength(8);
  // They go on to the next one, and the roof comes back behind them.
  await page.evaluate(() => window.rts?.resume(4));
  await expect.poll(async () => (await now(page)).open).toEqual([]);
  await expect.poll(async () => (await now(page)).open, { timeout: 30_000 }).toEqual([SECOND]);
  await page.evaluate(() => window.rts?.pause());
  expect(await programs(page), "a shader was compiled in the battle").toBe(shaders);
  expect(problems).toEqual([]);
});

test("called back in the middle of it, everybody comes out", async ({ page }, info) => {
  const problems = await battlefield(page);
  await until(page, 300, (seen) => inside(seen) >= 2);
  await page.evaluate((unit) => window.rts?.select([unit]), OURS);
  const at = await page.evaluate(({ x, z }) => window.rts?.onPage(x + 3, z + 7), BUNKER);
  if (!at) throw new Error("that is not in view");
  await page.mouse.click(at.x, at.y, { button: "right" });
  const out = await until(page, 120, (seen) => seen.roles.every((role) => role === "None"));
  await page.screenshot({ path: info.outputPath("called-back.png") });
  const back = await page.evaluate(
    (unit) => window.rts?.state().entities.filter((e) => e.unit === unit),
    OURS,
  );
  expect(back?.every(({ inside }) => !inside)).toBe(true);
  expect(back).toHaveLength(out.roles.length);
  expect(back?.length).toBeGreaterThanOrEqual(6);
  await page.evaluate(() => window.rts?.resume(4));
  await expect.poll(async () => (await now(page)).open).toEqual([]);
  await page.evaluate(() => window.rts?.pause());
  expect(problems).toEqual([]);
});
