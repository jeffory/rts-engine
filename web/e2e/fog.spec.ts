import { expect, type Page, test } from "@playwright/test";
import { cameraStill, drawn, openAt } from "./battle.ts";

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
/** Enemies in the open, as the page has them, with how well their ground is drawn as seen. */
const enemies = (page: Page) =>
  page.evaluate(() =>
    (window.rts?.state().entities ?? [])
      .filter(({ owner, inside }) => owner === 1 && !inside)
      .map(({ id = -1, unit = -1, x = 0, z = 0 }) => ({
        id,
        unit,
        x,
        z,
        seen: window.rts?.seen(x, z) ?? 0,
      })),
  );
const fog = async (page: Page, on: boolean) => {
  await page.evaluate((on) => window.rts?.command(0, { fog: { on } }), on);
  await step(page, 1);
};
const camera = (page: Page, x: number, z: number, distance: number) =>
  page.evaluate((pose) => window.rts?.camera(pose), { x, z, distance });
/** Long enough for the minimap to have been drawn again. */
const redrawn = (page: Page) => page.waitForTimeout(200);

/** Whether the minimap has the red of an enemy at a place. */
const redAt = (page: Page, x: number, z: number) =>
  page.evaluate(
    ([x, z]) => {
      const canvas = document.querySelector<HTMLCanvasElement>("#minimap canvas");
      if (!canvas) throw new Error("there is no minimap");
      const copy = new OffscreenCanvas(canvas.width, canvas.width).getContext("2d");
      copy?.drawImage(canvas, 0, 0);
      const at = (metres: number) => Math.floor((metres / 256) * canvas.width);
      const [r = 0, g = 0, b = 0] = copy?.getImageData(at(x), at(z), 1, 1).data ?? [];
      return r > 220 && g < 140 && b < 100;
    },
    [x, z] as const,
  );

test("enemies are there exactly where the ground is drawn as seen", async ({ page }, info) => {
  const problems = await openAt(page, "scouting", 20);
  for (const ticks of [0, 100, 60, 160]) {
    if (ticks > 0) await step(page, ticks);
    const known = await enemies(page);
    for (const { id, seen } of known) expect(seen, `${id}`).toBeGreaterThan(0.5);
    const places = await page.evaluate(() => {
      const marks: number[] = [];
      for (let z = 0; z < 256; z++)
        for (let x = 0; x < 256; x++) marks.push(window.rts?.seen(x + 0.5, z + 0.5) ?? 0);
      return marks;
    });
    // Nothing moves meanwhile, so that everybody can be compared.
    await page.evaluate(() => window.rts?.command(0, { fog: { on: false } }));
    await page.evaluate(() => window.rts?.rendered());
    const all = await enemies(page);
    expect(all.length).toBeGreaterThan(known.length);
    const ids = new Set(known.map(({ id }) => id));
    for (const { id, x, z } of all) {
      const seen = (places[Math.floor(z) * 256 + Math.floor(x)] ?? 0) > 0.5;
      expect(ids.has(id), `${id} at ${x}, ${z}`).toBe(seen);
    }
    await page.evaluate(() => window.rts?.command(0, { fog: { on: true } }));
    await page.evaluate(() => window.rts?.rendered());
  }
  await camera(page, 128, 110, 110);
  await page.evaluate(() => window.rts?.rendered());
  await page.screenshot({ path: info.outputPath("fog.png") });
  expect(problems).toEqual([]);
});

test("a battle on a small map is seen right after one on a large map", async ({ page }) => {
  const problems = await openAt(page, "scouting", 20);
  await page.evaluate(async () => {
    await window.rts?.load("skirmish");
    await window.rts?.step(20);
    await window.rts?.rendered();
  });
  const seen = () =>
    page.evaluate(() => {
      const at = (x: number, z: number) => window.rts?.seen(x, z) ?? 0;
      const own = (window.rts?.state().entities ?? []).filter(({ owner }) => owner === 0);
      const places = Array.from({ length: 1024 }, (_, i) => at(4 * (i % 32), 4 * (i >> 5)));
      return { own: own.map(({ x = 0, z = 0 }) => at(x, z)), places };
    });
  const after = await seen();
  expect(after.own.length).toBeGreaterThan(0);
  expect(Math.min(...after.own)).toBe(1);
  await openAt(page, "skirmish", 20);
  expect(after).toEqual(await seen());
  expect(problems).toEqual([]);
});

test("an enemy out of sight cannot be found with the mouse or on the minimap", async ({ page }) => {
  await openAt(page, "scouting", 0);
  await fog(page, false);
  const all = await enemies(page);
  await fog(page, true);
  const known = new Set((await enemies(page)).map(({ unit }) => unit));
  const hidden = all.filter(({ unit }) => !known.has(unit));
  expect(hidden.length).toBeGreaterThan(5);
  // The minimap has one mark for each unit, in its middle.
  const unit = hidden.filter((e) => e.unit === hidden[0]?.unit);
  const middle = (axis: "x" | "z") => unit.reduce((sum, e) => sum + e[axis], 0) / unit.length;
  const [x, z] = [middle("x"), middle("z")];
  await camera(page, x, z, 40);
  await redrawn(page);
  expect(await redAt(page, x, z)).toBe(false);

  await page.evaluate(() => window.rts?.select([0]));
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  await page.mouse.move(at?.x ?? 0, at?.y ?? 0);
  await redrawn(page);
  expect(await page.evaluate(() => window.rts?.bars().length)).toBe(1);
  await page.mouse.click(at?.x ?? 0, at?.y ?? 0, { button: "right" });
  await step(page, 1);
  // It is an order to go there. The sights would tell that somebody is.
  expect(await page.evaluate(() => Object.keys(window.rts?.sights() ?? {}))).toEqual([]);
  const routes = await page.evaluate(() => window.rts?.routes([0]));
  expect(routes?.length).toBeGreaterThan(0);

  await fog(page, false);
  await redrawn(page);
  expect(await redAt(page, x, z)).toBe(true);
});

test("enemies who go out of sight leave a mark that runs out", async ({ page }, info) => {
  const problems = await openAt(page, "scouting", 160);
  expect(await page.locator(".last").count()).toBe(0);
  await camera(page, 128, 78, 90);
  // The scout car has been there and drives back.
  for (let i = 0; i < 40 && (await page.locator(".last").count()) === 0; i++) await step(page, 10);
  const [mark] = await page.evaluate(() => window.rts?.marks() ?? []);
  if (!mark) throw new Error("nobody was lost out of sight");
  expect((await enemies(page)).some(({ unit }) => unit === mark.unit)).toBe(false);
  const shown = page.locator(".last").first();
  await expect(shown).toHaveText(/^\d+ s$/);
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [mark.x, mark.z] as const);
  const box = await shown.boundingBox();
  expect(Math.abs((box?.x ?? 0) + 23 - (at?.x ?? 0))).toBeLessThan(6);
  await page.screenshot({ path: info.outputPath("marks.png") });
  await step(page, 610);
  const left = await page.evaluate(() => (window.rts?.marks() ?? []).map(({ unit }) => unit));
  expect(left).not.toContain(mark.unit);
  expect(problems).toEqual([]);
});

test("ground out of sight stays the way it was last seen", async ({ page }) => {
  await openAt(page, "scouting", 1);
  const height = (x: number, z: number) =>
    page.evaluate(([x, z]) => window.rts?.heightAt(x, z) ?? 0, [x, z] as const);
  const shell = async (x: number, z: number) => {
    const at_cm: [number, number] = [x * 100, z * 100];
    const before = await height(x, z);
    await page.evaluate(
      (at_cm) => window.rts?.command(0, { explode: { at_cm, radius_cm: 520, depth_cm: 200 } }),
      at_cm,
    );
    await step(page, 1);
    return before - (await height(x, z));
  };
  const seen = await page.evaluate(() => [window.rts?.seen(120, 40), window.rts?.seen(126, 128)]);
  expect(seen).toEqual([0, 1]);
  expect(await shell(126, 128)).toBeGreaterThan(1);
  expect(await shell(120, 40)).toBe(0);
  const flat = await height(120, 40);
  await fog(page, false);
  expect(flat - (await height(120, 40))).toBeGreaterThan(1);
});

test("the fog can be lifted in the sandbox, and only there", async ({ page }) => {
  const problems = await openAt(page, "scouting", 1);
  const box = page.getByLabel("Fog of war");
  await expect(box).toBeChecked();
  // The answer takes a while. The box must not jump back until then.
  const busy = page.evaluate(async () => {
    const from = performance.now();
    await window.rts?.step(8000);
    return performance.now() - from;
  });
  await box.uncheck();
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(100);
    await expect(box).not.toBeChecked({ timeout: 1 });
  }
  expect(await busy, "this was too short to tell").toBeGreaterThan(900);
  await step(page, 1);
  expect(await page.evaluate(() => window.rts?.seen(128, 20))).toBe(1);
  await box.check();
  await step(page, 1);
  expect(await page.evaluate(() => window.rts?.seen(128, 20))).toBe(0);

  await page.evaluate(() => window.rts?.load("sandbox"));
  await page.evaluate(() => window.rts?.rendered());
  await expect(box).not.toBeChecked();
  await page.evaluate(() => window.rts?.load("skirmish"));
  await expect(box).toBeDisabled();
  expect(problems).toEqual([]);
});

test("ground out of sight stands still during a pause", async ({ page }) => {
  const problems = await openAt(page, "scouting", 60);
  const [x, z] = [60, 60] as const;
  await camera(page, x, z, 90);
  await page.evaluate(() => window.rts?.resume());
  await page.waitForTimeout(3000);
  await page.keyboard.press("Space");
  await page.addStyleTag({ content: "#dev { display: none }" });
  // The camera comes to rest slowly, and a thousandth of a pixel changes the picture.
  await cameraStill(page, 1e-9);
  await drawn(page, 800);
  expect(await page.evaluate(([x, z]) => window.rts?.seen(x, z), [x, z] as const)).toBe(0);
  const first = await page.screenshot();
  await drawn(page, 1200);
  expect((await page.screenshot()).equals(first)).toBe(true);
  expect(problems).toEqual([]);
});
