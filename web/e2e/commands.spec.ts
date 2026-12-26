import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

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
  await expect(page.locator("#selection h2")).toHaveText("Rifle squad");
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

test("with nobody selected, dragging with the right button moves the ground along", async ({
  page,
}) => {
  const problems = await sandbox(page);
  const { squads } = await own(page);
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
  expect(await selected(page)).toEqual([]);
  expect(problems).toEqual([]);
});

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);

type Point = readonly [x: number, z: number];

/** Where a point on the ground is on the page. */
async function onPage(page: Page, [x, z]: Point): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  return at;
}

/** Holds a button down at one point and goes to another. */
async function hold(page: Page, from: Point, to: Point, button: "left" | "right" = "right") {
  const [start, end] = [await onPage(page, from), await onPage(page, to)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down({ button });
  await page.mouse.move(end.x, end.y, { steps: 6 });
}

/** The order that is drawn with the mouse, once the page has drawn it. */
const march = (page: Page) =>
  page.evaluate(async () => {
    await window.rts?.rendered();
    return window.rts?.march();
  });
const places = (page: Page) => page.evaluate(() => window.rts?.coverPreview() ?? []);
const members = (page: Page, units: number[]) =>
  page.evaluate(
    (units) => window.rts?.state().entities.filter(({ unit }) => units.includes(unit ?? -1)) ?? [],
    units,
  );

/** The orders given so far, oldest first. */
async function orders(page: Page): Promise<{ move?: Record<string, unknown> }[]> {
  await step(page, 1);
  const { commands } = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}") as {
    commands: { action: { move?: Record<string, unknown> } }[];
  };
  return commands.map(({ action }) => action);
}

/** Degrees between two directions. */
const apart = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

test("dragging with units selected sends them there, looking the way of the drag", async ({
  page,
}, info) => {
  const problems = await sandbox(page);
  const shaders = await page.evaluate(() => window.rts?.cost().programs);
  const { squads, tank } = await own(page);
  const units = [...squads.slice(0, 2), tank].sort((a, b) => a - b);
  await page.evaluate((units) => window.rts?.select(units), units);
  const pose = await page.evaluate(() => window.rts?.camera({}));

  const [from, to]: Point[] = [
    [112, 176],
    [124, 172],
  ];
  if (!from || !to) throw new Error("no points");
  await hold(page, from, to);
  await expect(page.locator("#view")).toHaveClass(/facing/);
  expect((await march(page))?.attack).toBe(false);
  const count = (await members(page, units)).length;
  await expect.poll(async () => (await places(page)).length).toBe(count);
  // The tank shows its place as well, and nobody has set off yet.
  const shown = await places(page);
  expect(shown.filter(({ value }) => value < 0)).toHaveLength(1);
  const waiting = await page.evaluate((units) => window.rts?.routes(units), units);
  expect(waiting?.flatMap(({ points }) => points)).toEqual([]);
  await page.screenshot({ path: info.outputPath("facing.png") });

  await page.mouse.up({ button: "right" });
  await expect(page.locator("#view")).not.toHaveClass(/facing/);
  expect(await march(page)).toBeUndefined();
  expect(await page.evaluate(() => window.rts?.camera({}))).toEqual(pose);
  expect(await selected(page)).toEqual(units);
  expect((await orders(page)).at(-1)).toMatchObject({ move: { units, queue: false } });

  await step(page, 700);
  const heading = (Math.atan2(to[0] - from[0], from[1] - to[1]) * 180) / Math.PI;
  const there = await members(page, units);
  expect(there).toHaveLength(count);
  for (const { x = 0, z = 0, facing, turret, unit } of there) {
    expect(apart(facing, heading)).toBeLessThan(6);
    expect(apart(turret, heading)).toBeLessThan(6);
    const nearest = Math.min(...shown.map((at) => Math.hypot(at.x - x, at.z - z)));
    // In a trench they push each other about, by less than a cell of the ground.
    expect(nearest).toBeLessThan(unit === squads[1] ? 0.3 : 1);
  }
  await page.mouse.move(800, 60);
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("arrived.png") });
  // The arrow was ready before it was needed.
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("an order to look somewhere can be queued, taken back, or be an attack-move", async ({
  page,
}, info) => {
  const problems = await sandbox(page);
  const { squads } = await own(page);
  const units = squads.slice(0, 1);
  await page.evaluate((units) => window.rts?.select(units), units);
  const before = (await orders(page)).length;

  await hold(page, [112, 176], [124, 176]);
  expect(await march(page)).toBeDefined();
  await page.keyboard.press("Escape");
  await expect.poll(() => march(page)).toBeUndefined();
  await page.mouse.up({ button: "right" });
  expect(await selected(page), "still selected").toEqual(units);
  expect(await orders(page)).toHaveLength(before);

  await page.keyboard.press("KeyF");
  await hold(page, [112, 176], [112, 164], "left");
  expect((await march(page))?.attack).toBe(true);
  await expect.poll(async () => (await places(page)).length).toBe(8);
  await page.screenshot({ path: info.outputPath("attack.png") });
  await page.mouse.up();
  await expect(page.locator("#view")).not.toHaveClass(/aiming/);
  await page.keyboard.down("Shift");
  await hold(page, [112, 190], [124, 190]);
  expect((await march(page))?.queue).toBe(true);
  await page.mouse.up({ button: "right" });
  await page.keyboard.up("Shift");

  const [first, second] = (await orders(page)).slice(before);
  expect(first?.move).toMatchObject({ units, attack: true, queue: false });
  expect(second?.move).toMatchObject({ units, queue: true });
  for (const [order, [x, z]] of [
    [first, [0, -1]],
    [second, [1, 0]],
  ] as const) {
    const { to_cm, towards_cm } = (order?.move ?? {}) as Record<string, [number, number]>;
    const [dx, dz] = [
      (towards_cm?.[0] ?? 0) - (to_cm?.[0] ?? 0),
      (towards_cm?.[1] ?? 0) - (to_cm?.[1] ?? 0),
    ];
    expect((dx * x + dz * z) / Math.hypot(dx, dz)).toBeGreaterThan(0.98);
  }
  expect(problems).toEqual([]);
});

test("those sent together stay together, until a second click lets each go", async ({ page }) => {
  const problems = await sandbox(page);
  const { squads, tank } = await own(page);
  const units = [squads.at(-1) ?? -1, tank].sort((a, b) => a - b);
  await page.evaluate((units) => window.rts?.select(units), units);
  const before = (await orders(page)).length;
  const { x, y } = await onPage(page, [100, 180]);
  const sent = async () => (await orders(page)).slice(before).map(({ move }) => move);

  await page.mouse.click(x, y, { button: "right" });
  const plain = await sent();
  expect(plain).toMatchObject([{ units, together: true }]);
  expect(plain[0]).not.toHaveProperty("attack");
  // Later on, the same click is nothing special.
  await page.waitForTimeout(500);
  await page.mouse.click(x, y, { button: "right" });
  expect(await sent()).toMatchObject([{ together: true }, { together: true }]);

  await page.waitForTimeout(500);
  await page.mouse.dblclick(x, y, { button: "right" });
  const [, , first, second] = await sent();
  expect(first).toMatchObject({ units, together: true });
  expect(second).toMatchObject({ units, queue: false });
  expect(second).not.toHaveProperty("together");
  expect(second?.to_cm).toEqual(first?.to_cm);

  // An attack-move is given with the other button, which must not select now.
  await page.waitForTimeout(500);
  await page.keyboard.press("f");
  await page.mouse.dblclick(x, y);
  const [attack, hurry] = (await sent()).slice(4);
  expect(attack).toMatchObject({ units, attack: true, together: true });
  expect(hurry).toMatchObject({ units, attack: true, to_cm: attack?.to_cm });
  expect(hurry).not.toHaveProperty("together");
  expect(await selected(page)).toEqual(units);
  await expect(page.locator("#view")).not.toHaveClass(/aiming/);
  expect(problems).toEqual([]);
});

test("the camera can be moved while a direction is drawn", async ({ page }) => {
  const problems = await sandbox(page);
  const { squads } = await own(page);
  await page.evaluate((units) => window.rts?.select(units), squads.slice(0, 1));
  await hold(page, [112, 176], [118, 176]);
  const first = await march(page);
  const x = () => page.evaluate(() => window.rts?.camera({}).x ?? 0);
  const start = await x();
  await page.keyboard.down("KeyD");
  await expect.poll(x).toBeGreaterThan(start + 8);
  await page.keyboard.up("KeyD");
  // The camera glides on for a moment, and the arrow goes with it.
  const tip = async () => (await march(page))?.towards?.x ?? 0;
  await expect.poll(tip).toBeGreaterThan((first?.towards?.x ?? 0) + 7);
  // Where they go stays where the drag began.
  expect((await march(page))?.at).toEqual(first?.at);
  await page.mouse.up({ button: "right" });
  const { to_cm } = ((await orders(page)).at(-1)?.move ?? {}) as { to_cm?: [number, number] };
  expect(Math.hypot((to_cm?.[0] ?? 0) - 11_200, (to_cm?.[1] ?? 0) - 17_600)).toBeLessThan(60);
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
