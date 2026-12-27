import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

/** In `take-the-gap`: a rifle squad, and the mortar beside it. */
const [RIFLES, MORTAR] = [4, 6];
/** In `grenade-dodged`: three are thrown at each of these. */
const [IN_THE_TRENCH, IN_THE_OPEN] = [0, 1];
const BLAST_M = 3;

const grenades = (page: Page) => page.evaluate(() => window.rts?.grenades());
const programs = (page: Page) => page.evaluate(() => window.rts?.cost().programs);
const heard = (page: Page) => page.evaluate(() => window.rts?.sounds().heard ?? {});
const select = (page: Page, ...units: number[]) =>
  page.evaluate((units) => window.rts?.select(units), units);
const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const throwing = (page: Page) => page.getByRole("button", { name: "Throw a grenade" });
const firing = (page: Page) => page.getByRole("button", { name: "Fire at a place" });
const sign = (page: Page) => page.locator("#sign");

async function look(page: Page, x: number, z: number, distance: number): Promise<void> {
  await page.evaluate((at) => window.rts?.camera({ ...at, heading: 0, pitch: 50 }), {
    ...{ x, z, distance },
  });
  await cameraStill(page);
}

async function pointAt(page: Page, x: number, z: number): Promise<void> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  await page.mouse.move(at.x, at.y);
}

/** Every order for a grenade so far. */
async function orders(page: Page): Promise<Record<string, unknown>[]> {
  await step(page, 1);
  const replay = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}");
  return replay.commands.flatMap(
    ({ action }: { action: Record<string, unknown> }) => action.grenade ?? [],
  );
}

/** Where a squad stands, one place for each. */
const people = (page: Page, unit: number) =>
  page.evaluate(
    (unit) =>
      (window.rts?.state().entities ?? [])
        .filter((e) => e.unit === unit)
        .map(({ x = 0, z = 0 }) => ({ x, z })),
    unit,
  );

test("a squad throws a grenade where the player clicks, and has to wait then", async ({
  page,
}, info) => {
  const problems = await openAt(page, "take-the-gap", 1);
  const [first] = await people(page, RIFLES);
  if (!first) throw new Error("nobody is there");
  const target = { x: first.x, z: first.z - 16 };
  // From so high up that no place is at the edge of the page, where the camera moves.
  await look(page, first.x, first.z - 14, 62);
  const shaders = await programs(page);
  await select(page, RIFLES);
  await page.keyboard.press("z");
  await expect(throwing(page)).toHaveAttribute("aria-pressed", "true");

  await pointAt(page, first.x, first.z - 1.5);
  await expect(sign(page)).toHaveText("Our own people are too close");
  await pointAt(page, first.x, first.z - 32);
  await expect(sign(page)).toHaveText("Too far away");
  await page.mouse.down();
  await page.mouse.up();
  expect(await orders(page)).toEqual([]);

  await pointAt(page, target.x, target.z);
  await expect(sign(page)).toHaveAttribute("data-says", "grenade");
  await expect.poll(async () => (await grenades(page))?.plan?.ready).toBe("ready");
  const [place] = (await grenades(page))?.plan?.places ?? [];
  expect(place?.wide).toBe(BLAST_M);
  await page.screenshot({ path: info.outputPath("before.png") });
  await page.mouse.down();
  await page.mouse.up();
  await expect(throwing(page)).toHaveAttribute("aria-pressed", "false");
  expect(await orders(page)).toMatchObject([{ units: [RIFLES] }]);

  const [thrown] = (await grenades(page))?.thrown ?? [];
  expect(thrown?.own).toBe(true);
  const off = Math.hypot(
    (thrown?.toX ?? 0) - (place?.x ?? 0),
    (thrown?.toZ ?? 0) - (place?.z ?? 0),
  );
  expect(off, "a throw is never exact").toBeLessThan(1);
  // Whoever throws is seen to do it. Nothing warns of one of our own.
  await step(page, 3);
  const doing = await page.evaluate(() => window.rts?.state().entities.map((e) => e.doing));
  expect(doing).toContain("throw");
  await step(page, 25);
  expect(await grenades(page)).toMatchObject({ thrown: [{ own: true }], marked: [] });
  await page.screenshot({ path: info.outputPath("in-the-air.png") });
  await expect(throwing(page).locator(".wait")).toHaveText(/^4\d s$/);
  await step(page, 60);
  expect((await grenades(page))?.thrown).toEqual([]);
  expect(await programs(page), "a shader was compiled in the battle").toBe(shaders);
  expect(problems).toEqual([]);
});

test("the last order is for a gun, if one is selected together with rifles", async ({ page }) => {
  const problems = await openAt(page, "take-the-gap", 1);
  await select(page, RIFLES, MORTAR);
  await expect(firing(page)).toBeVisible();
  await expect(throwing(page)).toBeHidden();
  const at = await firing(page).boundingBox();
  await page.keyboard.press("z");
  await expect(firing(page)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");

  // Tab picks one kind out of them.
  for (let i = 0; i < 2 && !(await throwing(page).isVisible()); i++) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(100);
  }
  await expect(firing(page)).toBeHidden();
  expect(await throwing(page).boundingBox(), "in the same place").toEqual(at);
  await page.keyboard.press("z");
  await expect(throwing(page)).toHaveAttribute("aria-pressed", "true");
  // It is put away if the selection makes the key mean something else.
  await select(page, MORTAR);
  await expect.poll(async () => (await grenades(page))?.plan).toBeUndefined();
  await expect(firing(page)).toHaveAttribute("aria-pressed", "false");
  expect(problems).toEqual([]);
});

for (const [name, unit, x] of [
  ["in a trench run along it", IN_THE_TRENCH, 98],
  ["in the open run", IN_THE_OPEN, 158],
] as const) {
  test(`those ${name} from grenades, which are marked until they go off`, async ({
    page,
  }, info) => {
    const problems = await openAt(page, "grenade-dodged", 40);
    await look(page, x, 128, 32);
    const shaders = await programs(page);
    // Nobody has seen who threw them, so they are known once they lie there.
    expect(await grenades(page)).toMatchObject({ marked: [] });
    const marked = async () => (await grenades(page))?.marked ?? [];
    const here = async () => (await marked()).filter((at) => Math.abs(at.x - x) < 10);
    for (let i = 0; i < 40 && (await here()).length < 3; i++) await step(page, 1);
    const first = await here();
    expect(first).toHaveLength(3);
    for (const { radius } of first) expect(radius).toBe(BLAST_M);
    await page.screenshot({ path: info.outputPath("marked.png") });

    // Right before the first one goes off.
    await step(page, 96 - (await page.evaluate(() => window.rts?.state().tick ?? 0)));
    const later = await here();
    expect(later).toHaveLength(3);
    for (const [i, { left }] of later.entries()) expect(left).toBeLessThan(first[i]?.left ?? 0);
    // They are as good as away from all of them.
    for (const at of await people(page, unit)) {
      const gaps = first.map((one) => Math.hypot(one.x - at.x, one.z - at.z));
      expect(Math.min(...gaps)).toBeGreaterThan(BLAST_M - 0.5);
    }
    await page.screenshot({ path: info.outputPath("away.png") });
    await step(page, 25);
    expect(await marked()).toEqual([]);
    expect(await programs(page), "a shader was compiled in the battle").toBe(shaders);
    expect(problems).toEqual([]);
  });
}

test("a pinned squad gets one without an order, and it can be heard", async ({ page }, info) => {
  const problems = await openAt(page, "grenade-pinned", 470);
  // Sounds need a click.
  await page.mouse.click(800, 200);
  await look(page, 128, 116, 45);
  const before = await heard(page);
  const shaders = await programs(page);
  await page.evaluate(() => window.rts?.resume());
  await expect
    .poll(async () => (await grenades(page))?.thrown.length, { intervals: [50], timeout: 10_000 })
    .toBe(1);
  expect((await grenades(page))?.thrown).toMatchObject([{ own: true }]);
  await page.screenshot({ path: info.outputPath("by-themselves.png") });
  await expect.poll(async () => (await grenades(page))?.thrown.length).toBe(0);
  await expect
    .poll(async () => (await heard(page)).explosion ?? 0)
    .toBeGreaterThan(before.explosion ?? 0);
  await page.evaluate(() => window.rts?.pause());
  const now = await heard(page);
  expect(now.throw).toBe((before.throw ?? 0) + 1);
  expect(now["grenade-roll"]).toBe((before["grenade-roll"] ?? 0) + 1);
  expect(await orders(page)).toEqual([]);
  expect(await programs(page), "a shader was compiled in the battle").toBe(shaders);
  expect(problems).toEqual([]);
});
