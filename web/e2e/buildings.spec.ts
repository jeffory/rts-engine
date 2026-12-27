import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

type Point = readonly [x: number, z: number];

const row = (page: Page) => page.getByRole("region", { name: "What to build" });
const names = (page: Page) => row(page).locator(".to-build:visible .name").allTextContents();
const lit = (page: Page) => row(page).locator('.to-build[aria-pressed="true"] .name');
const placing = (page: Page) => page.evaluate(() => window.rts?.site() !== undefined);
const structures = (page: Page) => page.evaluate(() => window.rts?.structures() ?? []);
const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);

async function onPage(page: Page, [x, z]: Point): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  return at;
}

/** Selects the last unit of a kind that the player has, and returns it. */
const select = (page: Page, kind: string) =>
  page.evaluate((kind) => {
    const all = window.rts?.state().entities.filter((e) => e.kind === kind && e.owner === 0);
    const unit = Math.max(...(all ?? []).map((e) => e.unit ?? -1));
    window.rts?.select([unit]);
    return unit;
  }, kind);

async function engineers(page: Page, scenario = "sandbox") {
  const problems = await openAt(page, scenario, 1);
  await select(page, "engineer_squad");
  await page.evaluate(() => window.rts?.camera({ x: 150, z: 192, distance: 66, heading: 0 }));
  await page.waitForTimeout(500);
  return problems;
}

test("the row shows six at a time in place of the orders, and nothing else moves", async ({
  page,
}, info) => {
  const problems = await engineers(page);
  const facts = page.locator("#selection .facts");
  const before = await facts.boundingBox();
  await expect(row(page)).toBeHidden();
  await page.keyboard.press("b");
  await expect(row(page)).toBeVisible();
  await expect(page.getByRole("button", { name: /Patrol$/ })).toBeHidden();
  expect(await facts.boundingBox()).toEqual(before);
  expect(await names(page)).toEqual([
    "Command post",
    "Supply depot",
    "Landing pad",
    "Signal mast",
    "Aid station",
    "Repair yard",
  ]);
  await page.screenshot({ path: info.outputPath("row.png") });
  await page.keyboard.press("Tab");
  expect(await names(page)).toContain("Barracks");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  expect(await names(page)).toContain("Bunker");
  await row(page).getByRole("button", { name: "Army" }).click();
  expect(await names(page)).toContain("Barracks");

  await page.keyboard.press("b");
  await expect(row(page)).toBeHidden();
  await expect(page.getByRole("button", { name: /Patrol$/ })).toBeVisible();
  // Whoever cannot build has no use for it.
  await page.keyboard.press("b");
  await select(page, "rifle_squad");
  await expect(row(page)).toBeHidden();
  await page.keyboard.press("b");
  await expect(row(page)).toBeHidden();
  expect(problems).toEqual([]);
});

test("every building has a key, whichever group is shown, and Escape goes one step back", async ({
  page,
}) => {
  const problems = await engineers(page);
  // T is for trenches and 2 for a group otherwise.
  await page.keyboard.press("Shift+Digit2");
  await page.keyboard.press("b");
  await page.keyboard.press("t");
  await expect(lit(page)).toHaveText("Barracks");
  expect(await page.evaluate(() => window.rts?.planning())).toBe(false);
  const { x, y } = await onPage(page, [150, 196]);
  await page.mouse.move(x, y);
  await expect.poll(() => placing(page)).toBe(true);
  await page.keyboard.press("2");
  await expect(lit(page)).toHaveText("Supply depot");
  await page.mouse.move(x + 5, y);
  await expect.poll(() => placing(page)).toBe(true);

  await page.keyboard.press("Escape");
  await expect(lit(page)).toHaveCount(0);
  await expect(row(page)).toBeVisible();
  expect(await placing(page)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(row(page)).toBeHidden();
  // They are themselves again.
  await page.keyboard.press("t");
  expect(await page.evaluate(() => window.rts?.planning())).toBe(true);
  await page.keyboard.press("Escape");
  // The right button puts everything away at once, and sends nobody anywhere.
  await page.keyboard.press("b");
  await page.keyboard.press("z");
  await page.mouse.click(x, y, { button: "right" });
  await expect(row(page)).toBeHidden();
  await expect(page.locator("#selection .doing")).toHaveText("Waiting for orders");
  expect(problems).toEqual([]);
});

test("keys that come faster than frames are taken one after the other", async ({ page }) => {
  const problems = await engineers(page);
  const { x, y } = await onPage(page, [150, 196]);
  await page.mouse.move(x, y);
  const press = (...codes: string[]) =>
    page.evaluate((codes) => {
      for (const code of codes) {
        const key = code.replace(/^(Key|Digit)/, "").toLowerCase();
        const init = { code, key, bubbles: true, cancelable: true };
        document.body.dispatchEvent(new KeyboardEvent("keydown", init));
        document.body.dispatchEvent(new KeyboardEvent("keyup", init));
      }
    }, codes);
  // The second one is chosen instead of the first, and is no group of units.
  await press("KeyB", "KeyZ", "Digit2");
  await expect(lit(page)).toHaveText("Supply depot");
  // As soon as the row is away, T is for trenches again.
  await press("Escape", "Escape", "KeyT");
  await expect.poll(() => page.evaluate(() => window.rts?.planning())).toBe(true);
  await expect(row(page)).toBeHidden();
  expect(problems).toEqual([]);
});

test("the camera still moves with its keys", async ({ page }) => {
  await engineers(page);
  await page.keyboard.press("b");
  const at = () => page.evaluate(() => window.rts?.camera({}).x ?? 0);
  const before = await at();
  await page.keyboard.down("d");
  await expect.poll(at).toBeGreaterThan(before + 2);
  await page.keyboard.up("d");
  await expect(row(page)).toBeVisible();
});

test("a card says what a building is for, and that it does nothing yet", async ({ page }, info) => {
  await engineers(page);
  await page.keyboard.press("b");
  const card = page.locator("#card");
  await row(page)
    .getByRole("button", { name: /Supply depot$/ })
    .hover();
  await expect(card.locator("h3")).toHaveText("Supply depot");
  await expect(card).toContainText("20 s for a squad of engineers");
  await expect(card).toContainText("So far it only stands in the way");
  const drawn = () => card.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth);
  await expect.poll(drawn).toBeGreaterThan(100);
  await page.screenshot({ path: info.outputPath("card.png") });
  await page.keyboard.press("Shift+Tab");
  await row(page)
    .getByRole("button", { name: /Bunker$/ })
    .hover();
  await expect(card.locator("h3")).toHaveText("Bunker");
  await expect(card).not.toContainText("So far");
});

test("engineers put up what was chosen, and nobody goes into it", async ({ page }, info) => {
  const problems = await engineers(page);
  const programs = () => page.evaluate(() => window.rts?.cost().programs);
  const shaders = await programs();
  await page.keyboard.press("b");
  await page.keyboard.press("5");
  const { x, y } = await onPage(page, [152, 196]);
  await page.mouse.move(x, y);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  await page.mouse.down();
  await page.mouse.move(x, y + 90, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await structures(page)).length).toBe(1);
  await expect(row(page)).toBeHidden();
  await step(page, 400);
  await expect(page.locator("#selection .doing")).toHaveText(/^Building an aid station, \d+%$/);
  await page.screenshot({ path: info.outputPath("half.png") });
  await step(page, 700);
  expect(await structures(page)).toMatchObject([{ finished: true, health: 100 }]);

  await select(page, "rifle_squad");
  await page.mouse.click(x, y, { button: "right" });
  await step(page, 5);
  await expect(page.locator("#selection .doing")).toHaveText("Moving");
  await step(page, 400);
  expect(await structures(page)).toMatchObject([{ garrison: undefined, inside: 0 }]);
  await page.screenshot({ path: info.outputPath("finished.png") });
  expect(await programs()).toBe(shaders);
  expect(problems).toEqual([]);
});

test("the longest group has room for its names and keys at every size", async ({ page }, info) => {
  await engineers(page);
  const sizes = [
    [1920, 1080],
    [1600, 900],
    [1366, 768],
    [1280, 720],
    [911, 512],
  ] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.keyboard.press("b");
    await row(page).getByRole("button", { name: "Defence" }).click();
    await expect(row(page).locator(".to-build:visible")).toHaveCount(8);
    await page.evaluate(() => window.rts?.rendered());
    const { gaps, beside } = await page.evaluate(() => {
      const shown = (all: Iterable<Element>) => [...all].filter((e) => e.checkVisibility());
      // A name can be wider than its button, so what counts is the letters.
      const inkOf = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        const boxes = [element.matches(".name") ? range : element];
        return boxes.map((box) => box.getBoundingClientRect())[0] as DOMRect;
      };
      const entries = shown(document.querySelectorAll(".to-build"));
      const gaps = [".icon", "kbd", ".name"].flatMap((part) => {
        const all = entries.flatMap((entry) => shown(entry.querySelectorAll(part)).map(inkOf));
        return all.slice(1).map((box, i) => box.left - (all[i]?.right ?? 0));
      });
      const box = (query: string) => document.querySelector(query)?.getBoundingClientRect();
      const ends = [entries[0], entries.at(-1)].map((e) => e?.getBoundingClientRect());
      const facts = box("#selection .facts")?.right ?? 0;
      const map = box("#minimap")?.left ?? 0;
      return {
        gaps,
        beside: [(ends[0]?.left ?? 0) - facts, map - (ends[1]?.right ?? Number.POSITIVE_INFINITY)],
      };
    });
    const at = `${width} px`;
    expect(gaps.length, at).toBeGreaterThanOrEqual(14);
    await page.screenshot({ path: info.outputPath(`row-${width}.png`) });
    expect.soft(Math.min(...gaps), `between two entries at ${at}`).toBeGreaterThanOrEqual(5);
    expect.soft(Math.min(...beside), `beside the row at ${at}`).toBeGreaterThanOrEqual(0);
    await page.keyboard.press("b");
  }
});

test("in the defence mode there is only what helps to dig in", async ({ page }, info) => {
  const problems = await engineers(page, "hold-the-gap");
  await page.keyboard.press("b");
  const sizes = [
    [1920, 1080],
    [1366, 768],
  ] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.rts?.rendered());
    expect(await names(page)).toEqual(["Bunker", "Sandbags", "Wire", "Minefield"]);
    await page.screenshot({ path: info.outputPath(`row-${width}.png`) });
  }
  await expect(row(page).getByRole("button", { name: "Base" })).toBeHidden();
  await expect(row(page).getByRole("button", { name: "Army" })).toBeHidden();
  await expect(row(page)).not.toContainText("the next", { useInnerText: true });
  // The key of the command post does nothing here, and neither does the order itself.
  await page.keyboard.press("1");
  await expect(lit(page)).toHaveCount(0);
  expect(await placing(page)).toBe(false);
  const ordered = (kind: string) =>
    page.evaluate(async (kind) => {
      const units = [...(window.rts?.selected() ?? [])];
      const at_cm: [number, number] = [15_500, 19_000];
      const towards_cm: [number, number] = [15_500, 15_000];
      await window.rts?.command(0, { build: { units, kind, at_cm, towards_cm } });
      await window.rts?.step(1);
      await window.rts?.rendered();
      return window.rts?.structures().length;
    }, kind);
  expect(await ordered("command_post")).toBe(0);
  expect(await ordered("barracks")).toBe(0);
  expect(await ordered("bunker")).toBe(1);

  await page.keyboard.press("m");
  await expect(lit(page)).toHaveText("Sandbags");
  expect(await page.evaluate(() => window.rts?.planning())).toBe(true);
  for (const corner of [
    [140, 196],
    [150, 196],
  ] as const) {
    const { x, y } = await onPage(page, corner);
    await page.mouse.click(x, y);
  }
  await expect(page.locator("#trench")).toContainText("10 m to lay");
  await page.keyboard.press("Enter");
  await step(page, 1);
  const plans = await page.evaluate(() => window.rts?.trenches() ?? []);
  expect(plans).toMatchObject([{ wall: true, finished: false }]);
  expect(problems).toEqual([]);
});

test("sandbags are laid from corner to corner", async ({ page }, info) => {
  const problems = await engineers(page);
  const bubble = page.locator("#trench");
  const click = async (at: Point) => {
    const { x, y } = await onPage(page, at);
    await page.mouse.click(x, y);
  };
  await page.keyboard.press("b");
  await row(page).getByRole("button", { name: "Defence" }).click();
  await row(page).getByRole("button", { name: "Sandbags" }).hover();
  await expect(page.locator(".building-card")).toContainText("Cover from either side");
  await page.screenshot({ path: info.outputPath("card.png") });
  await page.keyboard.press("m");
  await expect(lit(page)).toHaveText("Sandbags");
  await page.mouse.move(800, 400);
  await expect(bubble).toContainText("Click where the sandbags start");
  await page.screenshot({ path: info.outputPath("defence.png") });
  await click([140, 196]);
  await click([152, 196]);
  await expect(bubble).toContainText("12 m to lay");
  await expect(bubble.getByRole("button", { name: /^Lay/ })).toBeVisible();
  await click([152, 202]);
  await expect(bubble).toContainText(/1[78] m to lay/);
  await page.screenshot({ path: info.outputPath("sandbags.png") });

  // One step back at a time, and in the end to the row.
  await page.keyboard.press("Escape");
  await expect(bubble).toContainText("12 m to lay");
  await page.keyboard.press("Escape");
  await expect(bubble).toBeHidden();
  await expect(row(page)).toBeVisible();
  await expect(lit(page)).toHaveCount(0);

  await page.keyboard.press("m");
  await click([140, 196]);
  await click([152, 196]);
  await expect(bubble).toContainText("12 m to lay");
  await page.keyboard.press("Enter");
  await expect(row(page)).toBeHidden();
  await step(page, 60);
  await expect(page.locator("#selection .doing")).toHaveText(/^Laying sandbags/);
  const plans = () => page.evaluate(() => window.rts?.trenches() ?? []);
  expect(await plans()).toMatchObject([{ wall: true, finished: false }]);
  await expect(page.getByText(/^Lay \d+%$/)).toBeVisible();
  await page.screenshot({ path: info.outputPath("laying.png") });
  // A trench is not joined to them.
  await page.keyboard.press("t");
  await click([146, 197]);
  const [corner] = await page.evaluate(() => window.rts?.planned().corners ?? []);
  expect(corner?.[1]).toBeCloseTo(197, 0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await step(page, 500);
  expect(await plans()).toEqual([]);
  await page.screenshot({ path: info.outputPath("laid.png") });
  expect(problems).toEqual([]);
});

test("a side has only so many sandbags, and the tool says so", async ({ page }, info) => {
  const problems = await engineers(page);
  const bubble = page.locator("#trench");
  await page.keyboard.press("b");
  await page.keyboard.press("m");
  // Five rows of 27 m, one below the other.
  const rows = [190, 193.5, 197, 200.5, 204];
  const corners = rows.flatMap((z, i): Point[] => {
    const ends: Point[] = [
      [141, z],
      [168, z],
    ];
    return i % 2 === 0 ? ends : ends.reverse();
  });
  for (const at of corners) {
    const { x, y } = await onPage(page, at);
    await page.mouse.click(x, y);
  }
  await expect(bubble).toContainText("then your side has all of its 120 m");
  await page.screenshot({ path: info.outputPath("all-of-them.png") });
  while (await page.evaluate(() => window.rts?.planning())) await page.keyboard.press("Escape");

  // Without turns, as two sections share their ground there and count once.
  await page.evaluate(async (rows) => {
    const units = window.rts?.selected() ?? [];
    for (const z of rows) {
      const line_cm: [number, number][] = [
        [14_100, z * 100],
        [16_800, z * 100],
      ];
      await window.rts?.command(0, { lay_wall: { units: [...units], line_cm, queue: true } });
    }
  }, rows);
  await step(page, 1);
  await page.keyboard.press("m");
  const spent = /^Your side has all of its 120 m already/;
  await page.mouse.move(700, 300);
  await expect(bubble).toHaveText(spent);
  await page.mouse.click(700, 300);
  await page.mouse.click(900, 300);
  await expect(bubble).toHaveText(spent);
  await expect(bubble.getByRole("button", { name: /^Lay/ })).toBeHidden();
  expect(problems).toEqual([]);
});

test("wire is laid like sandbags, and is not joined to them", async ({ page }, info) => {
  const problems = await engineers(page);
  const bubble = page.locator("#trench");
  const click = async (at: Point) => {
    const { x, y } = await onPage(page, at);
    await page.mouse.click(x, y);
  };
  const plans = () => page.evaluate(() => window.rts?.trenches() ?? []);
  await page.keyboard.press("b");
  await page.keyboard.press("m");
  await click([142, 196]);
  await click([152, 196]);
  await expect(bubble).toContainText("10 m to lay");
  await page.keyboard.press("Enter");
  await step(page, 1);
  await page.keyboard.press("b");
  await page.keyboard.press(",");
  await expect(lit(page)).toHaveText("Wire");
  await page.mouse.move(800, 400);
  await expect(bubble).toContainText("Click where the wire starts");
  await click([142, 197.5]);
  await click([152, 197.5]);
  await expect(bubble).toContainText("10 m to lay");
  const corners = await page.evaluate(() => window.rts?.planned().corners ?? []);
  for (const [, z] of corners) expect(z).toBeCloseTo(197.5, 0);
  await page.screenshot({ path: info.outputPath("both.png") });
  await page.keyboard.press("Shift+Enter");
  await step(page, 1);
  expect((await plans()).map(({ wall, wire }) => [wall, wire])).toEqual([
    [true, false],
    [false, true],
  ]);
  await step(page, 900);
  expect(await plans()).toEqual([]);
  await page.screenshot({ path: info.outputPath("both-laid.png") });
  expect(problems).toEqual([]);
});

test("mines are laid from the row, and counted one by one", async ({ page }, info) => {
  const problems = await engineers(page);
  const programs = () => page.evaluate(() => window.rts?.cost().programs);
  const shaders = await programs();
  const bubble = page.locator("#trench");
  const point = async (at: Point) => {
    const { x, y } = await onPage(page, at);
    await page.mouse.move(x, y);
    return { x, y };
  };
  const click = async (at: Point) => {
    const { x, y } = await point(at);
    await page.mouse.click(x, y);
  };
  const starts = () => page.evaluate(() => window.rts?.planned().corners[0] ?? []);
  await page.keyboard.press("b");
  await row(page).getByRole("button", { name: "Defence" }).click();
  await row(page).getByRole("button", { name: "Minefield" }).hover();
  const card = page.locator(".building-card");
  await expect(card).toContainText("Minefield");
  await expect(card).toContainText("12 mines");
  const drawn = () => card.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth);
  await expect.poll(drawn).toBeGreaterThan(100);
  await page.screenshot({ path: info.outputPath("card.png") });
  await page.keyboard.press(".");
  await expect(lit(page)).toHaveText("Minefield");
  await page.mouse.move(800, 400);
  await expect(bubble).toContainText("Click where the mines start");
  await click([140, 196]);
  await point([150, 196]);
  await expect(bubble).toContainText("4 mines to lay");
  await click([150, 196]);
  await point([155, 196]);
  await expect(bubble).toContainText("click to add 2 mines");
  await expect(bubble).not.toContainText("as long as");
  await page.screenshot({ path: info.outputPath("planning.png") });
  await page.keyboard.press("Enter");
  await expect(row(page)).toBeHidden();
  await step(page, 60);
  await expect(page.locator("#selection .doing")).toHaveText(/^Laying mines/);
  const plans = () => page.evaluate(() => window.rts?.trenches() ?? []);
  expect(await plans()).toMatchObject([{ mines: true, finished: false }]);

  // A second row beside the first is not pulled into it, and takes what is left.
  await page.keyboard.press("b");
  await page.keyboard.press(".");
  await click([140, 199]);
  expect((await starts())[1]).toBeCloseTo(199, 0);
  await point([165, 199]);
  await expect(bubble).toContainText("8 mines to lay, then your side has all of its 12 mines");
  await click([165, 199]);
  await page.screenshot({ path: info.outputPath("second-row.png") });
  await page.keyboard.press("Shift+Enter");
  await step(page, 1);
  await page.keyboard.press("b");
  await page.keyboard.press(".");
  await page.mouse.move(700, 300);
  await expect(bubble).toHaveText(/^Your side has all of its 12 mines already/);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await step(page, 1200);
  expect(await plans()).toEqual([]);
  expect(await page.evaluate(() => window.rts?.mines().length)).toBe(12);
  await page.screenshot({ path: info.outputPath("laid.png") });
  expect(await programs(), "a shader was compiled").toBe(shaders);
  expect(problems).toEqual([]);
});
