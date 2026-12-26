import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

type Point = readonly [x: number, z: number];

/** Where a point on the ground is on the page. */
async function onPage(page: Page, [x, z]: Point): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  return at;
}

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const height = (page: Page, [x, z]: Point) =>
  page.evaluate(([x, z]) => window.rts?.heightAt(x, z) ?? 0, [x, z] as const);
const plans = (page: Page) => page.evaluate(() => window.rts?.trenches() ?? []);
const planning = (page: Page) => page.evaluate(() => window.rts?.planning() ?? false);

/** The sandbox with one squad of engineers selected. */
async function engineers(page: Page): Promise<{ unit: number; problems: string[] }> {
  const problems = await openAt(page, "sandbox", 1);
  const unit = await page.evaluate(() => {
    const rts = window.rts;
    const unit = rts?.state().entities.find((e) => e.kind === "engineer_squad")?.unit ?? -1;
    rts?.select([unit]);
    rts?.camera({ x: 100, z: 176, distance: 42, heading: 0 });
    return unit;
  });
  await cameraStill(page);
  return { unit, problems };
}

/** Drags with the trench tool, which must be in use. */
async function drag(page: Page, from: Point, to: Point): Promise<void> {
  const [start, end] = [await onPage(page, from), await onPage(page, to)];
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}

const FROM: Point = [97, 173];
const TO: Point = [107, 180];
const MIDDLE: Point = [102, 176.5];

test("a dragged line is previewed, confirmed and dug", async ({ page }, info) => {
  const { problems } = await engineers(page);
  const before = await height(page, MIDDLE);
  await page.getByRole("button", { name: "Dig a trench" }).click();
  await drag(page, FROM, TO);
  await expect(page.locator("#trench")).toContainText("12 m to dig");
  // Nothing has been ordered yet.
  await step(page, 5);
  expect(await plans(page)).toEqual([]);
  await page.screenshot({ path: info.outputPath("preview.png") });

  await page.keyboard.press("Enter");
  await expect(page.locator("#trench")).toBeHidden();
  expect(await planning(page)).toBe(false);
  // Long before the first sections are finished, and everyone is at work.
  await step(page, 90);
  const sections = (await plans(page))[0]?.sections ?? [];
  expect(sections).toHaveLength(12);
  expect(sections.some(({ left }) => left > 0 && left < 1.6)).toBe(true);
  await page.screenshot({ path: info.outputPath("half-dug.png") });

  await step(page, 700);
  expect(await plans(page)).toEqual([]);
  expect(before - (await height(page, MIDDLE))).toBeGreaterThan(1.4);
  await page.screenshot({ path: info.outputPath("dug.png") });
  expect(problems).toEqual([]);
});

test("a trench is planned with clicks, and its end follows the mouse", async ({ page }, info) => {
  const { unit, problems } = await engineers(page);
  const bubble = page.locator("#trench");
  const move = async (at: Point) => {
    const { x, y } = await onPage(page, at);
    await page.mouse.move(x, y);
  };
  const press = async (at: Point) => {
    const { x, y } = await onPage(page, at);
    await page.mouse.click(x, y);
  };
  await move(FROM);
  await page.keyboard.press("KeyT");
  await expect(bubble).toContainText("Click where the trench starts");
  await press(FROM);
  await expect(bubble).toContainText("Click where it ends or turns");
  // No button is held down.
  await move([103, 173]);
  await expect(bubble).toContainText("6 m to dig");
  await expect(bubble.getByRole("button")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("start.png") });
  await move([105, 173]);
  await expect(bubble).toContainText("8 m to dig");

  await press([105, 173]);
  await expect(bubble.getByRole("button", { name: "Dig" })).toBeVisible();
  await move([105, 180]);
  // Seven more, but they are not part of it before the next click.
  await expect(bubble).toContainText("8 m to dig");
  await expect(bubble).toContainText("click to add 7 m");
  await page.screenshot({ path: info.outputPath("next.png") });
  await page.keyboard.press("Enter");
  expect(await planning(page)).toBe(false);
  await step(page, 1);
  expect((await plans(page)).map(({ sections }) => sections.length)).toEqual([8]);

  // With only a start, Enter digs up to the mouse.
  await page.keyboard.press("KeyT");
  await press([97, 180]);
  await move([102, 180]);
  await expect(bubble).toContainText("5 m to dig");
  await page.keyboard.press("Shift+Enter");
  await step(page, 1);
  expect((await plans(page)).map(({ sections }) => sections.length)).toEqual([8, 5]);
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([unit]);
  expect(problems).toEqual([]);
});

test("a trench shows how far it has come, and whether the selected units can dig it", async ({
  page,
}, info) => {
  const { unit, problems } = await engineers(page);
  const badge = page.locator("#sites > div");
  const offer = page.locator("#work");
  await expect(badge).toHaveCount(0);
  await page.keyboard.press("KeyT");
  await drag(page, FROM, TO);
  await page.keyboard.press("Enter");
  await step(page, 1);
  await expect(badge).toHaveAttribute("aria-valuenow", "0");

  // The mouse is on the last section, and engineers are selected.
  await expect(offer).toHaveText("Dig 0%");
  await step(page, 200);
  const percent = async () => Number(await badge.getAttribute("aria-valuenow"));
  await expect.poll(percent).toBeGreaterThan(20);
  expect(await percent()).toBeLessThan(90);
  await expect(offer).toHaveText(`Dig ${await percent()}%`);
  // Of its 40 marks, as many are lit as the number says, from the first one on.
  const lit = () =>
    badge
      .locator("line")
      .evaluateAll((ticks) => ticks.map((tick) => tick.classList.contains("done")));
  const marks = Array.from({ length: 40 }, (_, i) => i);
  const share = Math.round((await percent()) * 0.4);
  await expect.poll(lit).toEqual(marks.map((i) => i < share));
  const middle = await onPage(page, MIDDLE);
  const box = await badge.boundingBox();
  expect(Math.abs((box?.x ?? 0) + (box?.width ?? 0) / 2 - middle.x)).toBeLessThan(30);
  await page.screenshot({ path: info.outputPath("progress.png") });

  // Riflemen cannot dig, and nothing is offered away from the trench.
  const rifles = await page.evaluate(
    () => window.rts?.state().entities.find((e) => e.kind === "rifle_squad")?.unit ?? -1,
  );
  await page.evaluate((unit) => window.rts?.select([unit]), rifles);
  await expect(offer).toBeHidden();
  await page.evaluate((unit) => window.rts?.select([unit]), unit);
  await expect(offer).toBeVisible();
  const away = await onPage(page, [92, 180]);
  await page.mouse.move(away.x, away.y);
  await expect(offer).toBeHidden();

  await step(page, 700);
  await expect(badge).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("several trenches are chained and dug as one", async ({ page }, info) => {
  const { problems } = await engineers(page);
  const press = async (at: Point) => {
    const { x, y } = await onPage(page, at);
    await page.mouse.click(x, y);
  };
  const bubble = page.locator("#trench");
  await page.keyboard.press("KeyT");
  await drag(page, FROM, [103, 173]);
  await expect(bubble).toContainText("6 m to dig");
  await press([103, 179]);
  await expect(bubble).toContainText("12 m to dig");
  // Where a drag begins does not matter, only where it ends.
  await drag(page, [95, 180], [110, 179]);
  await expect(bubble).toContainText("19 m to dig");
  await page.screenshot({ path: info.outputPath("chain.png") });

  await page.keyboard.press("Escape");
  await expect(bubble).toContainText("12 m to dig");
  expect(await planning(page)).toBe(true);
  await press([109, 179]);
  await expect(bubble).toContainText("18 m to dig");
  await page.keyboard.press("Enter");
  expect(await planning(page)).toBe(false);
  await step(page, 1);
  expect(await plans(page)).toHaveLength(1);

  // A branch joins the plan, though nothing is dug there yet. It is dug after
  // the rest.
  await page.keyboard.press("KeyT");
  await drag(page, [101, 174.2], [101, 167]);
  await page.keyboard.press("Shift+Enter");
  await step(page, 1);
  const branch = (await plans(page))[1]?.sections ?? [];
  expect(branch[0]?.z).toBeCloseTo(172.5, 0);
  expect(branch).toHaveLength(6);
  await step(page, 400);
  await page.screenshot({ path: info.outputPath("chain-half-dug.png") });
  await step(page, 1_100);
  await page.screenshot({ path: info.outputPath("chain-dug.png") });
  const deep = await Promise.all(
    (
      [
        [100, 173],
        [103, 176],
        [107, 179],
      ] as const
    ).map((at) => height(page, at)),
  );
  const level = await height(page, [115, 173]);
  for (const at of deep) expect(level - at).toBeGreaterThan(1.2);
  expect(problems).toEqual([]);
});

test("a chain that gets too long says so", async ({ page }, info) => {
  const { problems } = await engineers(page);
  await page.evaluate(() => window.rts?.camera({ x: 100, z: 190, distance: 90, heading: 0 }));
  await page.waitForTimeout(700);
  const bubble = page.locator("#trench");
  await page.keyboard.press("KeyT");
  const corners: Point[] = [
    [80, 180],
    [120, 180],
    [120, 190],
    [80, 190],
    [80, 200],
  ];
  for (const at of corners) {
    const { x, y } = await onPage(page, at);
    await page.mouse.click(x, y);
  }
  await expect(bubble).toContainText("m to dig");
  await expect(bubble).not.toContainText("as long as one can be");
  const { x, y } = await onPage(page, [120, 200]);
  await page.mouse.click(x, y);
  await expect(bubble).toContainText("as long as one can be");
  await page.screenshot({ path: info.outputPath("too-long.png") });
  // Taking a piece back makes it whole again.
  await page.keyboard.press("Escape");
  await expect(bubble).not.toContainText("as long as one can be");
  // The mouse is still where the line got too long.
  await expect(bubble).toContainText(/click to add the last \d+ m/);
  expect(problems).toEqual([]);
});

test("engineers in a trench dig on from in there", async ({ page }, info) => {
  const { unit, problems } = await engineers(page);
  const level = await height(page, [103, 176]);
  const squad = () =>
    page.evaluate((unit) => {
      const rts = window.rts;
      const members = rts?.state().entities.filter((e) => e.unit === unit) ?? [];
      return members.map(({ x = 0, z = 0, doing }) => ({ doing, y: rts?.heightAt(x, z) ?? 0 }));
    }, unit);
  await page.evaluate(
    (unit) =>
      window.rts?.command(0, {
        move: { units: [unit], to_cm: [10_300, 16_850], queue: false, attack: false },
      }),
    unit,
  );
  await step(page, 300);
  for (const { y } of await squad()) expect(level - y).toBeGreaterThan(1.2);

  await page.keyboard.press("KeyT");
  await drag(page, [103, 170], [103, 180]);
  await page.keyboard.press("Enter");
  let dug = 0;
  for (let round = 1; round <= 40 && (round === 1 || (await plans(page)).length > 0); round++) {
    await step(page, 20);
    const now = await squad();
    for (const { y } of now) expect(level - y, `after ${round * 20} ticks`).toBeGreaterThan(1);
    dug += now.filter(({ doing }) => doing === "dig").length;
    if (round === 10) await page.screenshot({ path: info.outputPath("from-inside.png") });
  }
  expect(await plans(page)).toEqual([]);
  // They are seen at work, not just standing there.
  expect(dug).toBeGreaterThan(20);
  await page.screenshot({ path: info.outputPath("from-inside-done.png") });
  expect(problems).toEqual([]);
});

test("what cannot be dug is marked in the preview", async ({ page }, info) => {
  const { problems } = await engineers(page);
  await page.evaluate(() => window.rts?.camera({ x: 97, z: 152, distance: 45 }));
  await page.waitForTimeout(700);
  await page.keyboard.press("KeyT");
  await page.mouse.move(400, 300);
  await page.mouse.down();
  await page.mouse.move(1200, 520, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator("#trench")).toContainText(/\d+ m to dig, \d+ m blocked/);
  await page.screenshot({ path: info.outputPath("blocked.png") });
  expect(problems).toEqual([]);
});

test("work can be interrupted, taken up again and abandoned", async ({ page }) => {
  const { unit } = await engineers(page);
  const dug = async () => {
    const sections = (await plans(page))[0]?.sections ?? [];
    return sections.reduce((sum, { left }) => sum + 1.6 - left, 0);
  };
  await page.keyboard.press("KeyT");
  await drag(page, FROM, TO);
  await page.keyboard.press("Enter");
  await step(page, 150);
  const first = await dug();
  expect(first).toBeGreaterThan(0.5);

  await page.keyboard.press("KeyX");
  await step(page, 100);
  const stopped = await dug();
  await step(page, 100);
  expect(await dug()).toBe(stopped);

  // A right-click on what is left of the plan.
  const open = (await plans(page))[0]?.sections.find(({ state }) => state === "open");
  const at = await onPage(page, [open?.x ?? 0, open?.z ?? 0]);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await step(page, 100);
  expect(await dug()).toBeGreaterThan(stopped + 0.5);
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([unit]);

  const left = (await plans(page))[0]?.sections.findLast(({ state }) => state === "open");
  const there = await onPage(page, [left?.x ?? 0, left?.z ?? 0]);
  await page.mouse.move(there.x, there.y);
  await page.keyboard.press("Delete");
  await step(page, 2);
  expect(await plans(page)).toEqual([]);
});

test("cancelling the tool gives no order and keeps the selection", async ({ page }) => {
  const { unit } = await engineers(page);
  const route = () =>
    page.evaluate(async (unit) => (await window.rts?.routes([unit]))?.[0]?.points ?? [], unit);
  for (const cancel of ["Escape", "right-click"]) {
    await page.keyboard.press("KeyT");
    await drag(page, FROM, TO);
    await expect(page.locator("#trench")).toBeVisible();
    if (cancel === "Escape") await page.keyboard.press("Escape");
    else await page.mouse.click(500, 300, { button: "right" });
    await expect(page.locator("#trench")).toBeHidden();
    expect(await planning(page), cancel).toBe(false);
    await step(page, 3);
    expect(await route(), cancel).toEqual([]);
    expect(await plans(page), cancel).toEqual([]);
    expect(await page.evaluate(() => window.rts?.selected()), cancel).toEqual([unit]);
  }
});

test("units that cannot dig get no trench tool", async ({ page }) => {
  await engineers(page);
  await page.evaluate(() => {
    const rifles = window.rts?.state().entities.find((e) => e.kind === "rifle_squad");
    window.rts?.select([rifles?.unit ?? -1]);
  });
  await expect(page.locator("#selection h2")).toHaveText("Rifle squad");
  await expect(page.getByRole("button", { name: "Dig a trench" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Build a bunker" })).toBeDisabled();
  await page.keyboard.press("KeyT");
  expect(await planning(page)).toBe(false);
});

test("a vehicle on its way turns aside when a trench closes the gap", async ({ page }, info) => {
  const problems = await openAt(page, "digging", 150);
  /** How far east the way ahead goes. The gap being closed is at 80 m. */
  const east = () =>
    page.evaluate(async () => {
      const [route] = (await window.rts?.routes([0])) ?? [];
      return Math.max(...(route?.points ?? []).map(([x]) => x));
    });
  expect(await east()).toBeLessThan(85);
  await step(page, 80);
  expect(await east()).toBeGreaterThan(180);
  await page.evaluate(() => {
    window.rts?.show("routes", true);
    window.rts?.camera({ x: 135, z: 112, distance: 135, heading: 0 });
  });
  await page.waitForTimeout(700);
  await page.screenshot({ path: info.outputPath("rerouted.png") });
  expect(problems).toEqual([]);
});

test("a trench that was shelled is offered for repair, and mended", async ({ page }, info) => {
  const { problems } = await engineers(page);
  // On a straight piece of a trench that came with the map.
  const hit: Point = [94, 165];
  await page.evaluate(([x, z]) => window.rts?.camera({ x, z, distance: 20, heading: 0 }), hit);
  const offer = page.locator("#work");
  const doing = page.locator("#selection");
  const programs = () => page.evaluate(() => window.rts?.cost().programs);
  const shot = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
  const point = async () => {
    await cameraStill(page);
    const { x, y } = await onPage(page, hit);
    await page.mouse.move(x, y);
    return { x, y };
  };
  const [shaders, whole] = [await programs(), await height(page, hit)];
  await point();
  await expect(offer).toBeHidden();
  await shot("whole");

  const shell = (at: Point) =>
    page.evaluate(
      ([x, z]) =>
        window.rts?.command(0, {
          explode: { at_cm: [x * 100, z * 100], radius_cm: 180, depth_cm: 55 },
        }),
      at,
    );
  for (const at of [hit, [96, 167.5], [92, 162.5]] as const) await shell(at);
  await step(page, 2);
  const { x, y } = await point();
  await expect(offer).toHaveText(/^Repair \d\d%$/);
  // It is no plan of ours that waits to be finished.
  expect(await plans(page)).toEqual([]);
  await expect(page.locator("#sites > div")).toHaveCount(0);
  await shot("damaged");

  await page.mouse.click(x, y, { button: "right" });
  await step(page, 160);
  await expect(doing).toContainText(/Mending a trench, \d\d%/);
  for (let i = 0; i < 6; i++) {
    await shot(`mending-${i}`);
    await step(page, 25);
  }
  await step(page, 400);
  await expect(offer).toBeHidden();
  await expect(doing).toContainText("Waiting for orders");
  expect(await height(page, hit)).toBeCloseTo(whole, 1);
  expect(await programs()).toBe(shaders);
  await shot("mended");

  // Away from the screen the player is told, as with a bunker.
  await shell(hit);
  await step(page, 2);
  const again = await point();
  await expect(offer).toBeVisible();
  await page.mouse.click(again.x, again.y, { button: "right" });
  await step(page, 20);
  await page.evaluate(() => window.rts?.camera({ x: 215, z: 215, distance: 40 }));
  await cameraStill(page);
  for (let i = 0; i < 6; i++) await step(page, 80);
  const told = page.locator("#alerts button").filter({ hasText: "Work finished" });
  await expect(told).toHaveCount(1);
  expect(problems).toEqual([]);
});
