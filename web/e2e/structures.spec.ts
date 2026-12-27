import { expect, type Page, test } from "@playwright/test";
import { openAt, placeBunker } from "./battle.ts";

type Point = readonly [x: number, z: number];

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const entities = (page: Page) => page.evaluate(() => window.rts?.state().entities ?? []);
const structures = (page: Page) => page.evaluate(() => window.rts?.structures() ?? []);
const site = (page: Page) => page.evaluate(() => window.rts?.site());
const programs = (page: Page) => page.evaluate(() => window.rts?.cost().programs);

/** Where a point on the ground is on the page. */
async function onPage(page: Page, [x, z]: Point): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  return at;
}

async function click(page: Page, at: Point, button: "left" | "right" = "left"): Promise<void> {
  const { x, y } = await onPage(page, at);
  await page.mouse.click(x, y, { button });
}

async function unitOf(page: Page, kind: string): Promise<number> {
  const found = (await entities(page)).filter((e) => e.kind === kind && e.owner === 0);
  return Math.max(...found.map(({ unit }) => unit ?? -1));
}

/** The sandbox with engineers and riflemen near some level ground. */
async function sandbox(page: Page) {
  const problems = await openAt(page, "sandbox", 1);
  const [engineers, rifles] = [
    await unitOf(page, "engineer_squad"),
    await unitOf(page, "rifle_squad"),
  ];
  await page.evaluate((unit) => {
    window.rts?.select([unit]);
    window.rts?.camera({ x: 146, z: 186, distance: 58, heading: 0 });
  }, engineers);
  await page.waitForTimeout(700);
  return { problems, engineers, rifles };
}

const SITE: Point = [144, 188];
const AHEAD: Point = [150, 182];

test("a bunker is placed, faced, built, entered and left with the mouse", async ({
  page,
}, info) => {
  const { problems, engineers, rifles } = await sandbox(page);
  const shaders = await programs(page);

  await placeBunker(page);
  await expect(page.getByRole("button", { name: /Bunker$/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const [start, end] = [await onPage(page, SITE), await onPage(page, AHEAD)];
  await page.mouse.move(start.x, start.y);
  await expect.poll(async () => (await site(page))?.fits).toBe(true);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await expect.poll(async () => (await site(page))?.heading).toBeCloseTo(Math.PI / 4, 1);
  await page.screenshot({ path: info.outputPath("site.png") });
  await page.mouse.up();
  await expect.poll(async () => site(page)).toBeUndefined();

  await step(page, 420);
  const [plan] = await structures(page);
  expect(plan).toMatchObject({ owner: 0, finished: false });
  expect(Math.hypot((plan?.x ?? 0) - SITE[0], (plan?.z ?? 0) - SITE[1])).toBeLessThan(0.3);
  expect(plan?.heading).toBeCloseTo(Math.PI / 4, 1);
  // How far it is, and what the selected engineers can do here.
  const badge = page.locator("#sites > div");
  const offer = page.locator("#work");
  await expect(badge).toHaveAttribute("aria-valuenow", `${plan?.health}`);
  const middle = await onPage(page, SITE);
  await page.mouse.move(middle.x, middle.y);
  await expect(offer).toHaveText(`Build ${plan?.health}%`);
  await page.screenshot({ path: info.outputPath("building.png") });
  await page.evaluate((units) => window.rts?.select(units), [rifles]);
  await expect(offer).toBeHidden();
  await step(page, 900);
  expect(await structures(page)).toMatchObject([{ finished: true, health: 100 }]);
  await expect(badge).toHaveCount(0);
  await page.evaluate((unit) => window.rts?.select([unit]), engineers);
  await expect(offer, "there is nothing left to do").toBeHidden();

  // Engineers are still selected. One squad goes in, whoever is nearest.
  await page.evaluate((units) => window.rts?.select(units), [rifles]);
  await click(page, SITE, "right");
  await step(page, 500);
  expect(await structures(page)).toMatchObject([{ garrison: rifles, holder: 0, inside: 8 }]);
  await expect(page.locator("#selection")).toContainText(/in a bunker/i);
  await page.mouse.move(400, 60);
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("inside.png") });

  // A click on the roof selects whoever is below it.
  await page.evaluate((unit) => window.rts?.select([unit]), engineers);
  await click(page, SITE);
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([rifles]);

  await click(page, [136, 194], "right");
  await step(page, 300);
  expect(await structures(page)).toMatchObject([{ garrison: undefined, inside: 0 }]);
  const outside = (await entities(page)).filter((e) => e.unit === rifles);
  expect(
    outside.every((e) => !e.inside && Math.hypot((e.x ?? 0) - 136, (e.z ?? 0) - 194) < 9),
  ).toBe(true);
  await expect(page.locator("#selection")).not.toContainText(/in a bunker/i);
  await page.screenshot({ path: info.outputPath("left.png") });
  expect(await programs(page)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("engineers are offered the repair of a bunker that was hit", async ({ page }, info) => {
  const { problems, engineers, rifles } = await sandbox(page);
  const at_cm = [SITE[0] * 100, SITE[1] * 100] as [number, number];
  await page.evaluate(
    ([unit, at_cm]) => {
      const towards_cm: [number, number] = [at_cm[0] + 1_000, at_cm[1]];
      const build = { units: [unit], kind: "bunker", at_cm, towards_cm, queue: false };
      return window.rts?.command(0, { build });
    },
    [engineers, at_cm] as const,
  );
  await step(page, 1_100);
  expect(await structures(page)).toMatchObject([{ finished: true }]);
  await page.evaluate(
    ([unit]) => window.rts?.command(0, { enter: { units: [unit], structure: 0, queue: false } }),
    [rifles] as const,
  );
  await step(page, 400);
  await page.evaluate(
    ([x, z]) => window.rts?.command(1, { spawn: { kind: "heavy_vehicle", at_cm: [x + 4_000, z] } }),
    at_cm,
  );
  const health = async () => (await structures(page))[0]?.health ?? 0;
  for (let i = 0; i < 60 && (await health()) === 100; i++) await step(page, 10);
  const left = await health();
  expect(left).toBeLessThan(100);
  const { x, y } = await onPage(page, SITE);
  await page.mouse.move(x, y);
  await expect(page.locator("#work")).toHaveText(`Repair ${left}%`);
  await page.screenshot({ path: info.outputPath("repair.png") });
  expect(problems).toEqual([]);
});

test("a site that does not fit is refused, and one that was begun can be given up", async ({
  page,
}, info) => {
  const { problems } = await sandbox(page);
  await page.getByRole("button", { name: /Build$/ }).click();
  await page.getByRole("button", { name: "Defence" }).click();
  await page.getByRole("button", { name: /Bunker$/ }).click();
  // Across the trench.
  const across = await onPage(page, [150, 161]);
  await page.mouse.move(across.x, across.y);
  await expect.poll(async () => (await site(page))?.fits).toBe(false);
  await page.screenshot({ path: info.outputPath("refused.png") });
  await page.mouse.down();
  await page.mouse.up();
  await step(page, 2);
  expect(await structures(page)).toEqual([]);
  // The tool waits for a better place.
  expect(await site(page)).toBeDefined();

  const good = await onPage(page, SITE);
  await page.mouse.move(good.x, good.y);
  await expect.poll(async () => (await site(page))?.fits).toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(async () => site(page)).toBeUndefined();
  await step(page, 60);
  expect(await structures(page)).toHaveLength(1);
  await page.keyboard.press("Delete");
  await step(page, 2);
  await expect.poll(async () => structures(page)).toEqual([]);

  await placeBunker(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Build$/ })).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  expect(problems).toEqual([]);
});

test("a tank gun brings a bunker down", async ({ page }, info) => {
  const problems = await openAt(page, "bunker-broken", 0);
  const shaders = await programs(page);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 126, distance: 34, heading: 150 }));
  await step(page, 100);
  let last = 100;
  for (let i = 0; i < 200 && last > 0; i++) {
    const [bunker] = await structures(page);
    if (last >= 45 && (bunker?.health ?? 0) < 45 && bunker) {
      await page.waitForTimeout(100);
      await page.screenshot({ path: info.outputPath("damaged.png") });
    }
    last = bunker?.health ?? 0;
    if (last > 0) await step(page, 10);
  }
  expect(last).toBe(0);
  await step(page, 6);
  await page.screenshot({ path: info.outputPath("falling.png") });
  for (let i = 0; i < 8; i++) await step(page, 20);
  await page.screenshot({ path: info.outputPath("rubble.png") });
  expect(await programs(page)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("a swarm runs into a trench", async ({ page }, info) => {
  const problems = await openAt(page, "swarm-trench", 260, { fog: false });
  const shaders = await programs(page);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 123, distance: 34, heading: 15 }));
  await page.waitForTimeout(600);
  const seen = new Set<string | undefined>();
  let left = 0;
  for (let i = 0; i < 24; i++) {
    await step(page, 4);
    const swarm = (await entities(page)).filter((e) => e.kind === "carver_pack");
    for (const { doing } of swarm) seen.add(doing);
    left = swarm.length;
    if (i === 6) await page.screenshot({ path: info.outputPath("fight.png") });
  }
  await page.screenshot({ path: info.outputPath("swarm.png") });
  expect(left).toBeGreaterThan(0);
  expect([...seen]).toEqual(expect.arrayContaining(["run", "strike"]));
  expect(await programs(page)).toBe(shaders);
  expect(problems).toEqual([]);
});
