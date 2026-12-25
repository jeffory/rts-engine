import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

/** The middle of a unit on the page. */
async function spot(page: Page, unit: number): Promise<{ x: number; y: number }> {
  const at = await page.evaluate((unit) => {
    const members = window.rts?.bodies().filter((body) => body.unit === unit) ?? [];
    return members[0] ? { x: members[0].x, y: members[0].y } : null;
  }, unit);
  if (!at) throw new Error(`unit ${unit} is not in view`);
  return at;
}

const selected = (page: Page) => page.evaluate(() => window.rts?.selected() ?? []);

/** Own units that are in view, by kind. */
async function own(page: Page): Promise<{ squads: number[]; tank: number }> {
  return page.evaluate(() => {
    const kinds = new Map(window.rts?.state().entities.map((e) => [e.unit, e.kind]));
    const inside = (b: { x: number; y: number }) =>
      b.x > 20 && b.y > 20 && b.x < innerWidth - 20 && b.y < innerHeight - 160;
    const bodies = window.rts?.bodies().filter((b) => b.owner === 0 && inside(b)) ?? [];
    const of = (kind: string) =>
      [...new Set(bodies.map((b) => b.unit))].filter((unit) => kinds.get(unit) === kind);
    return { squads: of("rifle_squad"), tank: of("heavy_vehicle")[0] ?? -1 };
  });
}

/** The sandbox from high enough to see several squads and the tank. */
async function sandbox(page: Page): Promise<string[]> {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 176, distance: 95, heading: 0 }));
  await cameraStill(page);
  return problems;
}

/**
 * The camera glides to the height of the ground below it. Until it is there,
 * the same place on the page is somewhere else in the world each time.
 */
async function cameraStill(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const seen = () => window.rts?.groundAt(innerWidth / 2, innerHeight / 3)?.z ?? 0;
    let before: number;
    do {
      before = seen();
      for (let i = 0; i < 6; i++) await new Promise((done) => requestAnimationFrame(done));
    } while (Math.abs(seen() - before) > 0.005);
  });
}

test("clicks, shift-clicks and double-clicks select units", async ({ page }) => {
  const problems = await sandbox(page);
  const { squads, tank } = await own(page);
  expect(squads.length).toBeGreaterThan(1);
  const [first = -1, second = -1] = squads;

  const click = async (unit: number, shift = false) => {
    const { x, y } = await spot(page, unit);
    // Far enough apart not to be taken for a double-click.
    await page.waitForTimeout(400);
    if (shift) await page.keyboard.down("Shift");
    await page.mouse.click(x, y);
    if (shift) await page.keyboard.up("Shift");
  };
  await click(first);
  expect(await selected(page)).toEqual([first]);
  await expect(page.locator("#selection ul")).toHaveText("1 Rifle squad");
  await click(tank, true);
  expect(await selected(page)).toEqual([first, tank].sort((a, b) => a - b));
  await click(first, true);
  expect(await selected(page)).toEqual([tank]);

  const { x, y } = await spot(page, second);
  await page.mouse.dblclick(x, y);
  expect(await selected(page)).toEqual(expect.arrayContaining(squads));
  expect(await selected(page)).not.toContain(tank);

  await page.keyboard.press("Escape");
  expect(await selected(page)).toEqual([]);
  await expect(page.locator("#selection")).toBeHidden();
  expect(problems).toEqual([]);
});

test("dragging a box selects own units, and groups bring them back", async ({ page }) => {
  await sandbox(page);
  await page.mouse.move(30, 30);
  await page.mouse.down();
  await page.mouse.move(1570, 740, { steps: 4 });
  await expect(page.locator("#box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("#box")).toBeHidden();
  const boxed = await selected(page);
  const { squads, tank } = await own(page);
  expect(boxed).toEqual(expect.arrayContaining([...squads, tank]));
  const owners = await page.evaluate(
    (units) =>
      window.rts
        ?.state()
        .entities.filter((e) => units.includes(e.unit ?? -1))
        .map((e) => e.owner),
    boxed,
  );
  expect(new Set(owners)).toEqual(new Set([0]));

  await page.keyboard.press("Shift+Digit1");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Digit1");
  expect(await selected(page)).toEqual(boxed);

  // Twice in a row also brings the group into view.
  const camera = () => page.evaluate(() => window.rts?.camera({}));
  await page.evaluate(() => window.rts?.camera({ x: 30, z: 40 }));
  await page.keyboard.press("Digit1");
  await page.keyboard.press("Digit1");
  await page.waitForTimeout(1500);
  expect((await camera())?.x).toBeGreaterThan(80);
  expect((await camera())?.z).toBeGreaterThan(130);
});

test("an order is marked on the next frame, before the simulation has it", async ({ page }) => {
  await sandbox(page);
  const { squads } = await own(page);
  await page.evaluate((units) => window.rts?.select(units), squads.slice(0, 1));
  await page.mouse.move(800, 200);
  await page.mouse.down({ button: "right" });
  // Paused, so whatever shows up cannot come from the simulation.
  const seen = page.evaluate(async () => {
    const rts = window.rts;
    if (!rts) throw new Error("no debug API");
    const before = { pings: rts.pings(), tick: rts.state().tick };
    await new Promise((done) => addEventListener("pointerup", done, { once: true, capture: true }));
    await new Promise((done) => requestAnimationFrame(done));
    return { before, pings: rts.pings(), tick: rts.state().tick };
  });
  await page.waitForTimeout(200);
  await page.mouse.up({ button: "right" });
  const { before, pings, tick } = await seen;
  expect(before.pings).toBe(0);
  expect(pings).toBe(1);
  expect(tick).toBe(before.tick);
});

test("dragging with the right button moves the ground along and gives no order", async ({
  page,
}) => {
  const problems = await sandbox(page);
  const { squads } = await own(page);
  await page.evaluate((units) => window.rts?.select(units), squads);
  const ground = (x: number, y: number) =>
    page.evaluate(([x, y]) => window.rts?.groundAt(x, y), [x, y] as const);
  await page.mouse.move(700, 300);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(710, 300);
  await page.waitForTimeout(100);
  const grabbed = await ground(710, 300);
  await page.mouse.move(1000, 520, { steps: 12 });
  // The height of the camera eases after the ground below it.
  await page.waitForTimeout(600);
  const now = await ground(1000, 520);
  await expect(page.locator("#view")).toHaveClass(/dragging/);
  expect(now?.x).toBeCloseTo(grabbed?.x ?? 0, 0);
  expect(now?.z).toBeCloseTo(grabbed?.z ?? 0, 0);
  await page.mouse.up({ button: "right" });
  await expect(page.locator("#view")).not.toHaveClass(/dragging/);

  await page.evaluate(() => window.rts?.step(3));
  const routes = await page.evaluate((units) => window.rts?.routes(units), squads);
  expect(routes?.flatMap(({ points }) => points)).toEqual([]);
  expect(await selected(page)).toEqual(squads);
  expect(problems).toEqual([]);
});

test("health shows over units that are selected or under the mouse", async ({ page }, info) => {
  const problems = await openAt(page, "entrenched", 500);
  const units = () => page.evaluate(() => window.rts?.bars().map(({ unit }) => unit));
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 104, distance: 80 }));
  await page.mouse.move(400, 60);
  await page.waitForTimeout(600);
  expect(await units()).toEqual([]);

  await page.evaluate(() => window.rts?.select([0]));
  await expect.poll(units).toEqual([0]);
  const { x, y } = await spot(page, 1);
  await page.mouse.move(x, y);
  await expect.poll(units).toEqual([0, 1]);

  // What it shows is what the simulation says.
  const { bars, members } = await page.evaluate(() => ({
    bars: window.rts?.bars() ?? [],
    members: window.rts?.state().entities.map(({ unit, health }) => ({ unit, health })) ?? [],
  }));
  for (const bar of bars) {
    const alive = members.filter(({ unit }) => unit === bar.unit).map(({ health }) => health);
    expect(bar.health).toEqual(alive.sort((a, b) => b - a));
    expect(bar.members).toBe(8);
    const bodies = await page.evaluate(
      (unit) => window.rts?.bodies().filter((body) => body.unit === unit) ?? [],
      bar.unit,
    );
    expect(bar.y).toBeLessThan(Math.max(...bodies.map((body) => body.y)));
    expect(bar.x).toBeGreaterThan(Math.min(...bodies.map((body) => body.x)) - 1);
    expect(bar.x).toBeLessThan(Math.max(...bodies.map((body) => body.x)) + 1);
  }
  await page.screenshot({ path: info.outputPath("health.png") });
  expect(problems).toEqual([]);
});

test("right-click moves, shift queues and X stops", async ({ page }) => {
  const problems = await sandbox(page);
  const { squads } = await own(page);
  const [unit = -1] = squads;
  await page.evaluate((unit) => window.rts?.select([unit]), unit);
  const step = (ticks: number) => page.evaluate((ticks) => window.rts?.step(ticks), ticks);
  const route = () =>
    page.evaluate(async (unit) => (await window.rts?.routes([unit]))?.[0]?.points ?? [], unit);
  const ground = (x: number, y: number) =>
    page.evaluate(([x, y]) => window.rts?.groundAt(x, y), [x, y] as const);

  const [first, second] = [await ground(800, 220), await ground(420, 200)];
  await page.mouse.click(800, 220, { button: "right" });
  await page.keyboard.down("Shift");
  await page.mouse.click(420, 200, { button: "right" });
  await page.keyboard.up("Shift");
  await step(2);
  const points = await route();
  const [endX = 0, endZ = 0] = points.at(-1) ?? [];
  expect(Math.hypot(endX - (second?.x ?? 0), endZ - (second?.z ?? 0))).toBeLessThan(4);
  const passes = points.map(([x, z]) => Math.hypot(x - (first?.x ?? 0), z - (first?.z ?? 0)));
  expect(Math.min(...passes)).toBeLessThan(4);

  await page.keyboard.press("KeyX");
  await step(40);
  expect(await route()).toEqual([]);
  expect(problems).toEqual([]);
});

test("routes can be shown while snapshots come and go", async ({ page }) => {
  const problems = await openAt(page, "passing", 0);
  await page.evaluate(async () => {
    window.rts?.show("routes", true);
    // Each burst replaces the snapshot that a request for routes began with.
    for (let i = 0; i < 40; i++) {
      await window.rts?.step(10);
      await new Promise((done) => setTimeout(done, 30));
    }
  });
  expect(problems).toEqual([]);
});

test("screenshots", async ({ page }, info) => {
  const problems = await openAt(page, "crossing", 300);
  const shot = async (name: string, view: { x: number; z: number; distance: number }) => {
    await page.evaluate(async (view) => {
      window.rts?.camera(view);
      await window.rts?.rendered();
    }, view);
    await page.waitForTimeout(500);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
  };
  await page.evaluate(() => window.rts?.show("routes", true));
  await shot("routes", { x: 128, z: 128, distance: 150 });
  await page.evaluate(() => {
    const units = window.rts?.state().entities.map((e) => e.unit ?? 0) ?? [];
    window.rts?.show("routes", false);
    window.rts?.select([...new Set(units)].filter((unit) => unit % 3 === 0));
  });
  await page.evaluate(() => window.rts?.step(150));
  await shot("chokepoint", { x: 128, z: 104, distance: 70 });
  expect(problems).toEqual([]);
});
