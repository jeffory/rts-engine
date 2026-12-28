import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt, placeBunker } from "./battle.ts";

type Point = readonly [x: number, z: number];

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const entities = (page: Page) => page.evaluate(() => window.rts?.state().entities ?? []);
const programs = (page: Page) => page.evaluate(() => window.rts?.cost().programs);
const ranges = (page: Page) => page.evaluate(() => window.rts?.ranges());
const onGround = async (page: Page) => (await ranges(page))?.onGround;
const said = async (page: Page) => {
  const verdict = (await ranges(page))?.verdict;
  return verdict && `${verdict.metres} m, ${verdict.words}`;
};
/** How far points are outside of the ranges, as the page works it out. */
const outside = (page: Page, which: "now" | "next", points: readonly Point[]) =>
  page.evaluate(
    ([which, points]) => points.map(([x, z]) => window.rts?.outside(which, x, z) ?? Number.NaN),
    [which, points] as const,
  );

async function mouseOver(page: Page, [x, z]: Point): Promise<void> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  await page.mouse.move(at.x, at.y);
}

/** Selects units, and looks at a point from above. */
async function look(page: Page, units: number[], [x, z]: Point, distance = 110): Promise<void> {
  await page.evaluate(
    async ([units, pose]) => {
      window.rts?.select(units);
      window.rts?.camera(pose);
      await window.rts?.rendered();
    },
    [units, { x, z, distance, heading: 0 }] as const,
  );
  await cameraStill(page);
}

/** How light the ground is at some points, from 0 to 255 for each colour. */
async function colours(page: Page, points: readonly Point[]): Promise<number[][]> {
  const picture = (await page.screenshot()).toString("base64");
  return page.evaluate(
    async ([picture, points]) => {
      const image = new Image();
      image.src = `data:image/png;base64,${picture}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height);
      const copy = canvas.getContext("2d", { willReadFrequently: true });
      copy?.drawImage(image, 0, 0);
      return points.map(([x, z]) => {
        const at = window.rts?.onPage(x, z) ?? { x: -1, y: -1 };
        return [...(copy?.getImageData(Math.round(at.x), Math.round(at.y), 1, 1).data ?? [])];
      });
    },
    [picture, points] as const,
  );
}

/** Points where the graphics card and the page do not agree. */
const disagreements = (page: Page, which: "now" | "next") =>
  page.evaluate((which) => {
    const wrong: unknown[] = [];
    const painted = window.rts?.painted(which);
    let inside = 0;
    for (let x = 4.5; x < 256; x += 9) {
      for (let z = 4.5; z < 256; z += 9) {
        const page = window.rts?.outside(which, x, z) ?? 0;
        const outside = painted?.(x, z).outside ?? Number.NaN;
        if (page < 0) inside++;
        // Further out than this it only has to know that it is outside.
        const right = page > 3 ? outside > 2.9 : Math.abs(outside - page) < 0.1;
        if (!right) wrong.push([x, z, page, outside]);
      }
    }
    return { wrong, inside };
  }, which);

test("V shows how far the selected units can shoot, at once", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  const [unit, others] = [3, [0, 1, 2, 4, 5]];
  await look(page, [unit], [126, 180]);
  const own = (await entities(page)).filter((e) => e.unit === unit);
  const shaders = await programs(page);
  const front = Math.min(...own.map(({ z }) => z ?? 0));
  // On level ground, half a metre inside and well outside of their 50 m.
  const x = own.find(({ z }) => z === front)?.x ?? 0;
  const edge = [
    [x, front - 49.5],
    [x, front - 52],
  ] as const;
  const before = await colours(page, edge);
  expect(await onGround(page)).toBe(false);

  await page.keyboard.down("v");
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
  expect(await onGround(page)).toBe(true);
  const shown = await colours(page, edge);
  await page.screenshot({ path: info.outputPath("one.png") });
  const lighter = (i: number) => (shown[i]?.[2] ?? 0) - (before[i]?.[2] ?? 0);
  expect(lighter(0)).toBeGreaterThan(25);
  expect(Math.abs(lighter(1))).toBeLessThan(8);
  expect(await outside(page, "now", edge)).toEqual([expect.closeTo(-0.5, 1), expect.closeTo(2, 1)]);
  const one = await disagreements(page, "now");
  expect(one.wrong).toEqual([]);

  // Several units have one outline round all that they reach together.
  await look(page, [unit, ...others], [126, 180]);
  const all = await disagreements(page, "now");
  expect(all.wrong).toEqual([]);
  expect(all.inside).toBeGreaterThan(one.inside * 1.3);
  await page.screenshot({ path: info.outputPath("several.png") });

  await page.keyboard.up("v");
  await expect.poll(() => onGround(page)).toBe(false);
  expect(await programs(page)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("the distance at the mouse is told while ranges are shown", async ({ page }) => {
  const problems = await openAt(page, "siege-mortar", 1, { fog: false });
  const finder = page.locator("#finder");
  // Beside the tube are two who only have rifles.
  await look(page, [2], [128, 60]);
  await mouseOver(page, [128, 65]);
  await page.waitForTimeout(100);
  await expect(finder).toBeHidden();

  await page.keyboard.down("v");
  await expect(finder).toBeVisible();
  await expect(finder).toHaveText(/^\d+ monly rifles$/);
  await mouseOver(page, [161, 55]);
  await expect.poll(() => said(page)).toMatch(/^3\d m, in range$/);
  await look(page, [0], [128, 100]);
  await mouseOver(page, [128, 66]);
  await expect.poll(() => said(page)).toMatch(/^6\d m, out of range$/);
  await expect(finder).toHaveClass("no");
  await page.keyboard.up("v");
  await expect(finder).toBeHidden();
  expect(problems).toEqual([]);
});

test("a mortar shows what is too close for it", async ({ page }, info) => {
  const problems = await openAt(page, "siege-mortar", 1, { fog: false });
  await look(page, [2], [128, 60]);
  await page.keyboard.down("v");
  await expect.poll(() => onGround(page)).toBe(true);
  await page.screenshot({ path: info.outputPath("mortar.png") });
  const tube = (await entities(page)).find((e) => e.weapon === "mortar");
  if (!tube) throw new Error("there is no mortar");
  const beside = [(tube.x ?? 0) + 10, tube.z ?? 0] as const;
  const near = await page.evaluate(([x, z]) => window.rts?.painted("now")(x, z), beside);
  // The rifles reach it, the tube does not.
  expect((await outside(page, "now", [beside]))[0]).toBeLessThan(-30);
  expect(near?.others).toBeGreaterThan(8);
  expect(near?.close).toBeLessThan(-8);
  expect((await disagreements(page, "now")).wrong).toEqual([]);
  expect(problems).toEqual([]);
});

test("a bunker shows as far as those inside can shoot", async ({ page }, info) => {
  const problems = await openAt(page, "bunker-holds", 200);
  expect((await entities(page)).filter(({ inside }) => inside)).toHaveLength(8);
  await look(page, [0], [128, 110]);
  expect(await onGround(page)).toBe(false);
  await page.keyboard.down("v");
  await expect.poll(() => onGround(page)).toBe(true);
  await page.screenshot({ path: info.outputPath("bunker.png") });
  // To the front, to both sides, and to the back where there is no port.
  const [front = 0, beyond = 0, left = 0, right = 0, back = 0] = await outside(page, "now", [
    [128, 80],
    [128, 72],
    [85, 128],
    [171, 128],
    [128, 140],
  ]);
  expect(front).toBeLessThan(0);
  expect(beyond).toBeGreaterThan(0);
  expect(left).toBeLessThan(0);
  expect(right).toBeLessThan(0);
  expect(back).toBeGreaterThan(5);
  expect((await disagreements(page, "now")).wrong).toEqual([]);
  expect(problems).toEqual([]);
});

test("before an order the range from there is shown, and is right", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  const unit = 3;
  await look(page, [unit], [126, 175]);
  const shaders = await programs(page);
  const goal: Point = [128, 150];
  await page.keyboard.press("f");
  await mouseOver(page, goal);
  await expect.poll(async () => (await ranges(page))?.next).toBe(8);
  // The mouse rests, so by now the simulation was asked about this very place.
  await page.waitForTimeout(500);
  await page.screenshot({ path: info.outputPath("before.png") });
  const points: Point[] = [
    [128, 98],
    [79, 150],
    [176, 145],
    [128, 201],
  ];
  const promised = await outside(page, "next", points);
  expect(Math.max(...promised.map(Math.abs))).toBeLessThan(8);
  expect((await disagreements(page, "next")).wrong).toEqual([]);

  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(async () => (await ranges(page))?.next).toBe(0);
  await step(page, 500);
  const kept = await outside(page, "now", points);
  for (const [i, promise] of promised.entries()) {
    expect(Math.abs((kept[i] ?? Number.NaN) - promise)).toBeLessThan(0.7);
  }
  expect(await programs(page)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("holding the right button shows it too, but a click does not", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, [3], [126, 175]);
  await mouseOver(page, [128, 150]);
  await page.evaluate(() => {
    const seen = { shown: false };
    Object.assign(window, { seen });
    const watch = () => {
      if (window.rts?.ranges().onGround) seen.shown = true;
      requestAnimationFrame(watch);
    };
    watch();
  });
  const seen = () =>
    page.evaluate(() => (window as unknown as { seen: { shown: boolean } }).seen.shown);
  await page.mouse.down({ button: "right" });
  await page.mouse.up({ button: "right" });
  await page.waitForTimeout(300);
  expect(await seen()).toBe(false);

  await page.mouse.down({ button: "right" });
  await expect.poll(async () => (await ranges(page))?.next).toBe(8);
  expect(await onGround(page)).toBe(true);
  // Dragged, the direction matters, and not how far away the mouse is.
  await expect(page.locator("#finder")).toBeVisible();
  await mouseOver(page, [140, 150]);
  await expect(page.locator("#finder")).toBeHidden();
  expect((await ranges(page))?.next).toBe(8);
  await page.keyboard.press("Escape");
  await expect.poll(() => onGround(page)).toBe(false);
  expect((await ranges(page))?.next).toBe(0);
  expect(problems).toEqual([]);
});

test("a bunker that is to be built shows what could be hit from it", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, [12], [146, 186], 80);
  await placeBunker(page);
  await mouseOver(page, [144, 188]);
  await expect.poll(async () => (await ranges(page))?.next).toBeGreaterThan(3);
  await page.screenshot({ path: info.outputPath("site.png") });
  const [front = 0, back = 0] = await outside(page, "next", [
    [144, 175],
    [144, 200],
  ]);
  expect(front).toBeLessThan(0);
  expect(back).toBeGreaterThan(5);
  // Nothing can be hit from where it does not fit.
  await mouseOver(page, [150, 161]);
  await expect.poll(async () => (await ranges(page))?.next).toBe(0);
  // Nor from a building that nobody goes into.
  await mouseOver(page, [144, 188]);
  await expect.poll(async () => (await ranges(page))?.next).toBeGreaterThan(3);
  await page.keyboard.press("4");
  await mouseOver(page, [144, 189]);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  await expect.poll(async () => (await ranges(page))?.next).toBe(0);
  expect(problems).toEqual([]);
});
