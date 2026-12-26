import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const entities = (page: Page) => page.evaluate(() => window.rts?.state().entities ?? []);

/** Where a point on the ground is on the page. */
async function onPage(page: Page, x: number, z: number): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  return at;
}

/** The orders given so far, oldest first. */
async function orders(page: Page): Promise<unknown[]> {
  await step(page, 1);
  const replay = await page.evaluate(() => window.rts?.replay());
  const { commands } = JSON.parse(replay ?? "{}") as { commands: { action: unknown }[] };
  return commands.map(({ action }) => action);
}

test("a machine gun pins an assault, and the page shows it", async ({ page }, info) => {
  const problems = await openAt(page, "frontal-assault", 200);
  const shaders = await page.evaluate(() => window.rts?.cost().programs);
  await page.evaluate(() => {
    window.rts?.select([0, 1, 2]);
    window.rts?.camera({ x: 128, z: 84, distance: 46 });
  });
  await step(page, 240);
  const pinned = (await entities(page)).filter((e) => e.owner === 1 && e.pinned);
  expect(pinned.length).toBeGreaterThan(4);
  expect(pinned.every((e) => e.suppression >= 50)).toBe(true);
  expect(pinned.filter((e) => e.doing !== "prone" && e.doing !== "crawl")).toEqual([]);
  const mark = page.locator('#selection button [data-plight="pinned"]');
  await expect(mark.first()).toBeVisible();
  await expect(page.getByRole("button", { name: /pinned down/i }).first()).toBeVisible();
  await page.waitForTimeout(600);
  await page.screenshot({ path: info.outputPath("pinned.png") });
  // Tracers, flashes, dust and the dead were all ready before the first shot.
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("a tank drives one way and aims another", async ({ page }, info) => {
  const problems = await openAt(page, "skirmish", 330);
  const tank = async () => {
    const found = (await entities(page)).find((e) => e.kind === "heavy_vehicle");
    if (!found) throw new Error("the tank is gone");
    return found;
  };
  await page.evaluate(() => window.rts?.command(0, { move: { units: [1], to_cm: [10800, 9000] } }));
  await page.evaluate(() => window.rts?.camera({ x: 72, z: 88, distance: 26, heading: 0 }));
  const seen = new Set<string | undefined>();
  for (let i = 0; i < 40; i++) {
    await step(page, 2);
    seen.add((await tank()).doing);
    if (i === 24) await page.screenshot({ path: info.outputPath("driving.png") });
  }
  const { facing, turret } = await tank();
  expect(Math.abs(facing - 90)).toBeLessThan(25);
  expect(Math.abs(turret)).toBeLessThan(45);
  expect(seen).toContain("fires");
  await page.screenshot({ path: info.outputPath("aiming.png") });
  expect(problems).toEqual([]);
});

test("soldiers are seen doing what they do", async ({ page }) => {
  const problems = await openAt(page, "frontal-assault", 90, { fog: false });
  await step(page, 5);
  const seen = async (owner: number) => {
    const doing = (await entities(page)).filter((e) => e.owner === owner).map((e) => e.doing);
    return new Set(doing);
  };
  expect(await seen(1)).toEqual(new Set(["run"]));

  const load = (scenario: string) =>
    page.evaluate((scenario) => window.rts?.load(scenario), scenario);
  /** Whether anyone does that within a few seconds. They also walk in between. */
  const comes = async (doing: string) => {
    for (let i = 0; i < 12; i++) {
      if ((await seen(0)).has(doing)) return true;
      await step(page, 6);
    }
    return false;
  };
  await load("digging");
  await step(page, 120);
  expect(await comes("dig")).toBe(true);
  await load("even-fight");
  await step(page, 60);
  expect(await comes("aim")).toBe(true);
  expect(problems).toEqual([]);
});

test("guns are seen being set up, and packed up before their team leaves", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 0);
  const shaders = await page.evaluate(() => window.rts?.cost().programs);
  for (const [kind, x] of [
    ["machine_gun_squad", 10100],
    ["mortar_squad", 10700],
  ] as const) {
    await page.evaluate(
      ([kind, x]) => window.rts?.command(0, { spawn: { kind, at_cm: [x, 20800] } }),
      [kind, x] as const,
    );
  }
  await step(page, 1);
  await page.evaluate(() => window.rts?.camera({ x: 104, z: 208, distance: 42 }));
  const guns = async () =>
    (await entities(page)).filter(({ weapon }) => weapon === "machine_gun" || weapon === "mortar");
  const units = (await guns()).map(({ unit }) => unit ?? -1);
  expect(units.length).toBe(2);
  await page.evaluate((units) => window.rts?.select(units), units);
  const marks = () => page.evaluate(() => window.rts?.guns());
  const all = async (gun: string, doing: string) => {
    for (const seen of await guns()) expect([seen.gun, seen.doing]).toEqual([gun, doing]);
  };

  await step(page, 30);
  await all("settingUp", "mount");
  expect((await marks())?.rings).toBe(2);
  const cards = page.locator("#selection .line button");
  for (const card of await cards.all())
    await expect(card).toHaveAccessibleName(/setting up the gun/);
  await page.screenshot({ path: info.outputPath("setting-up.png") });

  await step(page, 60);
  await all("ready", "ready");
  expect((await marks())?.rings).toBe(0);
  await expect(cards).toHaveCount(2);
  for (const card of await cards.all()) await expect(card).toHaveAccessibleName(/gun ready/);

  const before = await guns();
  await page.evaluate(
    (units) => window.rts?.command(0, { move: { units, to_cm: [10400, 22500] } }),
    units,
  );
  await step(page, 20);
  await all("packingUp", "mount");
  expect((await marks())?.rings).toBe(2);
  expect((await guns()).map(({ x, z }) => [x, z])).toEqual(before.map(({ x, z }) => [x, z]));
  await step(page, 60);
  await all("packed", "run");
  expect((await marks())?.rings).toBe(0);
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("a machine gun is rested on the edge of a trench", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 0);
  const spawn = { kind: "machine_gun_squad", at_cm: [11800, 17500] as [number, number] };
  await page.evaluate((spawn) => window.rts?.command(0, { spawn }), spawn);
  await step(page, 1);
  const shaders = await page.evaluate(() => window.rts?.cost().programs);
  const gunner = async () => {
    const all = await entities(page);
    return all.filter(({ owner, weapon }) => owner === 0 && weapon === "machine_gun").at(-1);
  };
  const unit = (await gunner())?.unit ?? -1;
  await page.evaluate((unit) => window.rts?.select([unit]), unit);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 162, distance: 42, heading: 0 }));
  // Only now is it known where that is on the page.
  await page.evaluate(() => window.rts?.rendered());

  // The edge is marked at the cursor before anybody goes there.
  const there = await page.evaluate(() => window.rts?.onPage(118, 162));
  await page.mouse.move(there?.x ?? 0, there?.y ?? 0);
  const marks = () => page.evaluate(() => window.rts?.guns());
  await expect.poll(async () => (await marks())?.edges).toBe(1);
  const [first, ...others] = (await page.evaluate(() => window.rts?.coverPreview())) ?? [];
  expect([first?.rests, others.some(({ rests }) => rests)]).toEqual([true, false]);
  // The front is in the north.
  expect(Math.abs(first?.gun ?? 9)).toBeLessThan(0.6);
  await page.screenshot({ path: info.outputPath("edge-at-the-cursor.png") });

  await page.mouse.click(there?.x ?? 0, there?.y ?? 0, { button: "right" });
  for (let i = 0; i < 30 && (await gunner())?.gun !== "ready"; i++) await step(page, 20);
  const seen = await gunner();
  expect(seen).toMatchObject({ gun: "ready", doing: "ready", resting: true });
  expect(
    Math.hypot((seen?.x ?? 0) - (first?.x ?? 0), (seen?.z ?? 0) - (first?.z ?? 0)),
  ).toBeLessThan(0.5);
  // On the ledge he needs nothing else to stand on, and the bank is 1.3 m above it.
  expect((seen?.muzzle.y ?? 0) - (seen?.drawn?.y ?? 9)).toBeGreaterThan(1.3);
  expect((await marks())?.steps).toBe(0);
  await expect(page.locator("#selection .doing")).toContainText("Gun ready on an edge");
  await page.screenshot({ path: info.outputPath("rested.png") });
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("mortar shells break up a trench and those in it", async ({ page }, info) => {
  const problems = await openAt(page, "siege-mortar", 279, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 126, distance: 40 }));
  await page.waitForTimeout(700);
  const before = await entities(page);
  await step(page, 6);
  await page.screenshot({ path: info.outputPath("blast.png") });
  const after = await entities(page);
  expect(after.filter((e) => e.owner === 0).length).toBeLessThan(
    before.filter((e) => e.owner === 0).length,
  );
  await step(page, 40);
  await page.screenshot({ path: info.outputPath("after.png") });
  expect(problems).toEqual([]);
});

test("the cover preview shows the places that soldiers then take", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 0);
  const squad = await page.evaluate(async () => {
    const rts = window.rts;
    if (!rts) throw new Error("no debug API");
    const crater = { at_cm: [12000, 18000] as [number, number], radius_cm: 480, depth_cm: 190 };
    await rts.command(0, { explode: crater });
    await rts.step(2);
    rts.camera({ x: 121, z: 180, distance: 36 });
    await rts.rendered();
    const own = rts.state().entities.filter((e) => e.kind === "rifle_squad" && e.owner === 0);
    return Math.max(...own.map((e) => e.unit ?? 0));
  });
  await page.waitForTimeout(700);
  const shown = () => page.evaluate(() => window.rts?.coverPreview() ?? []);
  const crater = await onPage(page, 120, 181);
  await page.mouse.move(crater.x, crater.y);
  await page.waitForTimeout(200);
  expect(await shown()).toEqual([]);

  await page.evaluate((unit) => window.rts?.select([unit]), squad);
  await expect.poll(async () => (await shown()).length).toBe(8);
  const places = await shown();
  expect(places.filter(({ value }) => value >= 30).length).toBeGreaterThan(5);
  await page.screenshot({ path: info.outputPath("preview.png") });

  await page.mouse.click(crater.x, crater.y, { button: "right" });
  await step(page, 500);
  const near = ({ x = 0, z = 0 }: { x: number | undefined; z: number | undefined }) =>
    places.some((place) => Math.hypot(place.x - x, place.z - z) < 0.6);
  const members = (await entities(page)).filter((e) => e.unit === squad);
  expect(members).toHaveLength(8);
  expect(members.filter(near).length).toBeGreaterThanOrEqual(7);
  await page.screenshot({ path: info.outputPath("taken.png") });

  // Tanks do not care, and nothing is shown while the cursor is on the panel.
  await page.mouse.move(5, 5);
  await page.evaluate(() => window.rts?.select([]));
  await expect.poll(async () => (await shown()).length).toBe(0);
  expect(problems).toEqual([]);
});

test("F and a click attack, and so does a right-click on an enemy", async ({ page }) => {
  const problems = await openAt(page, "frontal-assault", 1, { fog: false });
  await page.evaluate(() => {
    window.rts?.select([0]);
    window.rts?.camera({ x: 128, z: 70, distance: 95 });
  });
  await page.waitForTimeout(700);
  const before = (await orders(page)).length;
  const field = page.locator("#view");
  const goal = await onPage(page, 128, 80);

  await page.keyboard.press("f");
  await expect(field).toHaveClass(/aiming/);
  await page.keyboard.press("Escape");
  await expect(field).not.toHaveClass(/aiming/);
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([0]);
  expect((await orders(page)).length).toBe(before);

  await page.getByRole("button", { name: "Attack-move" }).click();
  await page.mouse.click(goal.x, goal.y);
  await expect(field).not.toHaveClass(/aiming/);
  const [move] = (await orders(page)).slice(before) as { move: Record<string, unknown> }[];
  expect(move?.move).toMatchObject({ units: [0], attack: true });
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([0]);

  const enemy = (await entities(page)).find((e) => e.unit === 2);
  const at = await onPage(page, enemy?.x ?? 0, enemy?.z ?? 0);
  await page.mouse.click(at.x, at.y - 8, { button: "right" });
  expect((await orders(page)).at(-1)).toMatchObject({ attack: { units: [0], target: 2 } });
  expect(problems).toEqual([]);
});

test("an attack shows from where they will open fire, and at whom", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  const shaders = await page.evaluate(() => window.rts?.cost().programs);
  const [units, target] = [[1, 2], 7];
  await page.evaluate((units) => {
    window.rts?.select(units);
    window.rts?.camera({ x: 134, z: 106, distance: 110, heading: 0 });
  }, units);
  await page.waitForTimeout(1200);
  const members = async (unit: number) => (await entities(page)).filter((e) => e.unit === unit);
  const sights = () => page.evaluate(() => window.rts?.sights() ?? {});
  const routes = () =>
    page.evaluate(async (units) => (await window.rts?.routes(units)) ?? [], units);
  expect(await sights()).toEqual({});

  const [enemy] = await members(target);
  const at = await onPage(page, enemy?.x ?? 0, enemy?.z ?? 0);
  await page.mouse.click(at.x, at.y - 6, { button: "right" });
  await page.mouse.move(800, 640);
  await step(page, 6);
  const shown = await routes();
  const ends = shown.map(({ points }) => {
    const [x = 0, z = 0] = points.at(-1) ?? [];
    return { x, z };
  });
  const from = (end = { x: 0, z: 0 }, e: { x: number | undefined; z: number | undefined }) =>
    Math.hypot((e.x ?? 0) - end.x, (e.z ?? 0) - end.z);
  const they = await members(target);
  for (const [i, { places, targets }] of shown.entries()) {
    expect(places).toEqual([]);
    expect(targets).toEqual([{ unit: target, from: [ends[i]?.x, ends[i]?.z] }]);
    const nearest = Math.min(...they.map((e) => from(ends[i], e)));
    // That is as far as rifles reach. From there the ridge is not in the way.
    expect(Math.abs(nearest - 50)).toBeLessThan(3);
  }
  // Both attack the same squad, and one sight is enough for that.
  await expect.poll(async () => Object.keys(await sights())).toEqual([String(target)]);
  await page.waitForTimeout(900);
  const sight = (await sights())[target];
  for (const e of they) expect(from(sight, e)).toBeLessThan(sight?.radius ?? 0);
  await page.screenshot({ path: info.outputPath("on-the-way.png") });

  const stops = new Map<number, number>();
  for (let i = 0; i < 80 && stops.size < units.length; i++) {
    await step(page, 5);
    for (const [i, { unit, points }] of (await routes()).entries()) {
      const [leader] = await members(unit);
      if (points.length === 0 && leader && !stops.has(unit)) stops.set(unit, from(ends[i], leader));
    }
  }
  expect([...stops.keys()].sort()).toEqual(units);
  expect(Math.max(...stops.values())).toBeLessThan(5);
  // Nobody goes any further, and it still says whom they fire at.
  expect(Object.keys(await sights())).toEqual([String(target)]);
  await page.screenshot({ path: info.outputPath("firing.png") });
  await page.evaluate(() => window.rts?.select([]));
  await expect.poll(sights).toEqual({});
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("overlays show cover, places, lines of fire and suppression", async ({ page }, info) => {
  const problems = await openAt(page, "entrenched", 520);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 104, distance: 80 }));
  for (const name of [
    "Show cover values",
    "Show claimed positions",
    "Show lines of fire",
    "Show suppression",
  ]) {
    await page.getByLabel(name).check();
  }
  await page.waitForTimeout(900);
  await page.screenshot({ path: info.outputPath("overlays.png") });
  expect(problems).toEqual([]);
});

test("screenshots of a big battle", async ({ page }, info) => {
  const problems = await openAt(page, "big-battle", 620);
  for (const [name, pose] of [
    ["line", { x: 128, z: 150, distance: 60, heading: 0 }],
    ["pass", { x: 134, z: 118, distance: 90, heading: 25 }],
  ] as const) {
    await page.evaluate((pose) => window.rts?.camera(pose), pose);
    await page.waitForTimeout(700);
    await step(page, 1);
    await step(page, 1);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
  }
  expect(problems).toEqual([]);
});
