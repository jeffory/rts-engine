import { expect, type Page, test } from "@playwright/test";
import { openAt, placeBunker } from "./battle.ts";

type Point = readonly [x: number, z: number];

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const camera = (page: Page) => page.evaluate(() => window.rts?.camera({}) ?? { x: 0, z: 0 });
const selected = (page: Page) => page.evaluate(() => window.rts?.selected() ?? []);
const entities = (page: Page) => page.evaluate(() => window.rts?.state().entities ?? []);
/** Long enough for the minimap to have been drawn again. */
const redrawn = (page: Page) => page.waitForTimeout(200);

/** Where a point on the map is on the page, in the minimap. */
async function onMinimap(page: Page, [x, z]: Point, size = 256): Promise<{ x: number; y: number }> {
  const box = await page.locator("#minimap canvas").first().boundingBox();
  if (!box) throw new Error("there is no minimap");
  return { x: box.x + (x / size) * box.width, y: box.y + (z / size) * box.height };
}

/** A layer of the minimap: the field, or the outline on top of it. */
interface Layer {
  /** Pixels along a side. */
  side: number;
  data: number[];
}

/** Reads a copy, because reading the real one often would make Chrome treat it differently. */
function layer(page: Page, which: "field" | "outline"): Promise<Layer> {
  return page.evaluate((which) => {
    const canvases = document.querySelectorAll<HTMLCanvasElement>("#minimap canvas");
    const canvas = canvases[which === "field" ? 0 : 1];
    if (!canvas) throw new Error("there is no minimap");
    const side = canvas.width;
    const copy = new OffscreenCanvas(side, side).getContext("2d", { willReadFrequently: true });
    copy?.drawImage(canvas, 0, 0);
    return { side, data: [...(copy?.getImageData(0, 0, side, side).data ?? [])] };
  }, which);
}

/**
 * The colours at some points of the field in every frame, for longer than it
 * takes to blink once. Looking from outside takes about as long as a blink, so
 * it can come at the same moment of it each time.
 */
function watch(page: Page, points: readonly Point[], size = 256): Promise<number[][][]> {
  return page.evaluate(
    async ([points, size]) => {
      const canvas = document.querySelector<HTMLCanvasElement>("#minimap canvas");
      if (!canvas) throw new Error("there is no minimap");
      const { width: side } = canvas;
      const copy = new OffscreenCanvas(side, side).getContext("2d", { willReadFrequently: true });
      const at = (metres: number) => Math.floor((metres / size) * side);
      const seen: number[][][] = [];
      for (const start = performance.now(); performance.now() - start < 800; ) {
        await new Promise((done) => requestAnimationFrame(done));
        copy?.clearRect(0, 0, side, side);
        copy?.drawImage(canvas, 0, 0);
        seen.push(points.map(([x, z]) => [...(copy?.getImageData(at(x), at(z), 1, 1).data ?? [])]));
      }
      return seen;
    },
    [points, size] as const,
  );
}

/** Red, green, blue and alpha at a point on the map. The ground is clear glass. */
function pixel({ side, data }: Layer, [x, z]: Point, size = 256): number[] {
  const at = (metres: number) => Math.floor((metres / size) * side);
  return data.slice((at(z) * side + at(x)) * 4, (at(z) * side + at(x)) * 4 + 4);
}

/** Pale, or the amber of whoever is selected. No contour line is that solid. */
const isOurs = ([r = 0, g = 0, , a]: number[]) => r > 220 && g > 160 && a === 255;
const isSelected = (colour: number[]) => isOurs(colour) && (colour[2] ?? 0) < 90;
const isTheirs = ([r = 0, g = 0, b = 0]: number[]) => r > 220 && g < 140 && b < 100;
/** How clear a mark is on the glass. */
const clear = ([, , , a = 0]: number[]) => a;

/** The middle of every unit, with whose it is. Whoever is in a bunker is left out. */
async function middles(page: Page): Promise<{ unit: number; owner: number; at: Point }[]> {
  const units = new Map<number, { owner: number; all: Point[] }>();
  for (const { unit = -1, owner = -1, x = 0, z = 0, inside } of await entities(page)) {
    if (inside) continue;
    const known = units.get(unit) ?? { owner, all: [] };
    known.all.push([x, z]);
    units.set(unit, known);
  }
  const mean = (all: Point[], axis: 0 | 1) =>
    all.reduce((sum, at) => sum + at[axis], 0) / all.length;
  return [...units].map(([unit, { owner, all }]) => ({
    unit,
    owner,
    at: [mean(all, 0), mean(all, 1)],
  }));
}

test("every unit is where it is on the field, in the colour of its side", async ({ page }) => {
  for (const [scenario, ticks, size] of [
    ["sandbox", 1, 256],
    ["skirmish", 101, 128],
  ] as const) {
    const problems = await openAt(page, scenario, ticks, { fog: false });
    await redrawn(page);
    const all = await middles(page);
    const shown = await layer(page, "field");
    expect(new Set(all.map(({ owner }) => owner)).size).toBe(2);
    for (const { unit, owner, at } of all) {
      const colour = pixel(shown, at, size);
      expect(owner === 0 ? isOurs(colour) : isTheirs(colour), `${unit}: ${colour}`).toBe(true);
      expect(isSelected(colour)).toBe(false);
    }

    // Whoever is selected is lit up, and nobody else.
    const [chosen] = all.filter(({ owner }) => owner === 0);
    await page.evaluate((unit) => window.rts?.select([unit]), chosen?.unit ?? -1);
    await redrawn(page);
    const lit = await layer(page, "field");
    for (const { unit, at } of all) {
      expect(isSelected(pixel(lit, at, size)), `${unit}`).toBe(unit === chosen?.unit);
    }
    expect(problems).toEqual([]);
  }
});

test("a bunker and the post are marked, and whose the bunker is", async ({ page }) => {
  await openAt(page, "bunker-holds", 0);
  await redrawn(page);
  // Two metres from the middle, where nobody stands.
  const corner: Point = [126, 126];
  const empty = pixel(await layer(page, "field"), corner);
  expect(isOurs(empty) || isTheirs(empty)).toBe(false);
  await step(page, 400);
  await redrawn(page);
  const held = async () => layer(page, "field");
  expect(isOurs(pixel(await held(), corner))).toBe(true);
  // Those inside are being shot at, so there is a red ring around it, which blinks.
  const reach = (8.5 / (await held()).side) * 256;
  const around = Array.from({ length: 12 }, (_, i): Point => {
    const turn = (i * Math.PI) / 6;
    return [128 + reach * Math.sin(turn), 128 + reach * Math.cos(turn)];
  });
  const red = async () =>
    (await watch(page, around)).map((colours) => colours.filter(isTheirs).length);
  // In a pause nothing moves, so there it stays.
  expect(Math.min(...(await red()))).toBeGreaterThan(8);
  await page.evaluate(() => window.rts?.resume());
  const blinking = await red();
  expect(Math.max(...blinking)).toBeGreaterThan(8);
  expect(Math.min(...blinking)).toBe(0);

  await openAt(page, "hold-the-gap", 1);
  await redrawn(page);
  const field = await layer(page, "field");
  // The line is thin and has gaps, so not every point on it is in one.
  const post = Array.from({ length: 72 }, (_, i) => {
    const turn = (i * Math.PI) / 36;
    return pixel(field, [128 + 14 * Math.sin(turn), 134 + 14 * Math.cos(turn)]);
  });
  expect(post.filter((colour) => clear(colour) > 120).length).toBeGreaterThan(20);
});

test("the ground can be read, and craters and trenches appear on it", async ({ page }) => {
  await openAt(page, "sandbox", 0);
  await redrawn(page);
  const spot: Point = [60, 215];
  const calm = await layer(page, "field");
  // Around a point, as lines are thin.
  const near = (shown: Layer, [x, z]: Point) =>
    Math.max(
      ...[-2, -1, 0, 1, 2].flatMap((dx) =>
        [-2, -1, 0, 1, 2].map((dz) => clear(pixel(shown, [x + dx, z + dz]))),
      ),
    );
  expect(near(calm, spot)).toBeLessThan(20);
  // Both slopes of the ridge, its level top between them, and a trench.
  expect(near(calm, [60, 83])).toBeGreaterThan(90);
  expect(near(calm, [60, 96])).toBeLessThan(45);
  expect(near(calm, [60, 115])).toBeGreaterThan(90);
  expect(near(calm, [94, 165])).toBeGreaterThan(230);

  await page.evaluate(async ([x, z]) => {
    const at_cm: [number, number] = [x * 100, z * 100];
    await window.rts?.command(0, { explode: { at_cm, radius_cm: 520, depth_cm: 200 } });
  }, spot);
  await step(page, 1);
  await redrawn(page);
  expect(clear(pixel(await layer(page, "field"), spot))).toBeGreaterThan(90);
});

test("the outline goes round what the camera sees", async ({ page }) => {
  const problems = await openAt(page, "even-fight", 0);
  for (const pose of [
    { x: 128, z: 128, distance: 80, heading: 0 },
    { x: 100, z: 150, distance: 110, heading: 40 },
    { x: 180, z: 90, distance: 40, heading: -100 },
  ]) {
    await page.evaluate((pose) => window.rts?.camera(pose), pose);
    await redrawn(page);
    // Corners of the screen and the middles of its sides. The ground is level.
    const border = await page.evaluate(() =>
      [0, 0.5, 1].flatMap((x) =>
        [0, 0.5, 1]
          .filter((y) => x !== 0.5 || y !== 0.5)
          .map((y) => window.rts?.groundAt(x * innerWidth, y * innerHeight)),
      ),
    );
    const drawn = await layer(page, "outline");
    const metre = 256 / drawn.side;
    const missing = border.filter(
      (at) =>
        !at ||
        ![-1, 0, 1].some((dx) =>
          [-1, 0, 1].some(
            (dz) => (pixel(drawn, [at.x + dx * metre, at.z + dz * metre])[3] ?? 0) > 120,
          ),
        ),
    );
    expect(border).toHaveLength(8);
    expect(missing, JSON.stringify(pose)).toEqual([]);
  }
  expect(problems).toEqual([]);
});

test("a click jumps there and a drag takes the camera along", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.select([0, 4]));
  // Two marks are often only a pixel apart, so a click there cannot say whom to guard.
  await page.keyboard.press("n");
  const guard = page.getByRole("button", { name: "Guard" });
  await expect(guard).toHaveAttribute("aria-pressed", "true");

  const [first, second] = [await onMinimap(page, [60, 200]), await onMinimap(page, [190, 70])];
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.waitForTimeout(50);
  let pose = await camera(page);
  expect(Math.hypot(pose.x - 60, pose.z - 200)).toBeLessThan(1.5);
  await page.mouse.move(second.x, second.y, { steps: 5 });
  await page.waitForTimeout(50);
  pose = await camera(page);
  expect(Math.hypot(pose.x - 190, pose.z - 70)).toBeLessThan(1.5);
  // Over the field it is still the minimap that is being dragged on.
  await page.mouse.move(400, second.y, { steps: 5 });
  await page.waitForTimeout(50);
  pose = await camera(page);
  expect(pose.x).toBe(0);
  expect(Math.abs(pose.z - 70)).toBeLessThan(1.5);
  await page.mouse.up();
  await page.mouse.move(600, 300);
  await page.waitForTimeout(50);
  expect((await camera(page)).x).toBe(0);

  // Nothing on the field below has noticed.
  expect(await selected(page)).toEqual([0, 4]);
  await expect(guard).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#box")).toBeHidden();
  await step(page, 3);
  const routes = await page.evaluate(() => window.rts?.routes([0, 4]));
  expect(routes?.flatMap(({ points }) => points)).toEqual([]);
  expect(problems).toEqual([]);
});

test("a right-click sends the selected units, and Shift does so afterwards", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  const before = await camera(page);
  const route = () => page.evaluate(async () => (await window.rts?.routes([0]))?.[0]?.points ?? []);
  // With nobody selected there is nobody to send.
  const [first, second] = [await onMinimap(page, [60, 200]), await onMinimap(page, [128, 215])];
  await page.mouse.click(first.x, first.y, { button: "right" });
  expect(await page.evaluate(() => window.rts?.pings())).toBe(0);

  await page.evaluate(() => window.rts?.select([0]));
  await page.mouse.click(first.x, first.y, { button: "right" });
  expect(await page.evaluate(() => window.rts?.pings())).toBe(1);
  await page.keyboard.down("Shift");
  await page.mouse.click(second.x, second.y, { button: "right" });
  await page.keyboard.up("Shift");
  await step(page, 2);
  const points = await route();
  const [endX = 0, endZ = 0] = points.at(-1) ?? [];
  expect(Math.hypot(endX - 128, endZ - 215)).toBeLessThan(4);
  expect(Math.min(...points.map(([x, z]) => Math.hypot(x - 60, z - 200)))).toBeLessThan(4);
  expect(await selected(page)).toEqual([0]);
  expect(await camera(page)).toEqual(before);
  expect(problems).toEqual([]);
});

test("a second right-click on the same place lets each go as fast as it can", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.select([0, 4]));
  const at = await onMinimap(page, [60, 200]);
  await page.mouse.dblclick(at.x, at.y, { button: "right" });
  await step(page, 1);
  const { commands } = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}") as {
    commands: { action: { move?: Record<string, unknown> } }[];
  };
  const [first, second] = commands.map(({ action }) => action.move);
  expect(first).toMatchObject({ units: [0, 4], together: true });
  expect(second).toMatchObject({ units: [0, 4], to_cm: first?.to_cm });
  expect(second).not.toHaveProperty("together");
  expect(problems).toEqual([]);
});

/** The orders given so far, by their names. */
const orders = async (page: Page) => {
  const { commands } = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}") as {
    commands: { action: Record<string, Record<string, unknown>> }[];
  };
  return commands.map(({ action }) => action);
};

test("a click gives the order that waits for a place, and the camera stays", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.select([0, 4]));
  const before = await camera(page);
  const [first, second] = [await onMinimap(page, [60, 200]), await onMinimap(page, [128, 215])];
  const attack = page.getByRole("button", { name: "Attack-move" });
  const cursor = () => page.locator("#minimap").evaluate((map) => getComputedStyle(map).cursor);
  const usual = await cursor();

  await page.keyboard.press("f");
  await expect.poll(cursor).toBe("crosshair");
  // With Shift the next click is for the same.
  await page.keyboard.down("Shift");
  await page.mouse.click(first.x, first.y);
  await page.keyboard.up("Shift");
  await expect(attack).toHaveAttribute("aria-pressed", "true");
  // A drag is no more than a click here.
  await page.mouse.move(second.x, second.y);
  await page.mouse.down();
  await page.mouse.move(first.x, first.y, { steps: 4 });
  await page.mouse.up();
  await expect(attack).toHaveAttribute("aria-pressed", "false");
  await expect.poll(cursor).toBe(usual);
  expect(await page.evaluate(() => window.rts?.pings())).toBeGreaterThan(0);
  expect(await camera(page)).toEqual(before);
  await step(page, 1);
  const given = await orders(page);
  expect(given).toHaveLength(2);
  expect(given[0]).toMatchObject({ move: { units: [0, 4], attack: true, queue: true } });
  expect(given[1]).toMatchObject({ move: { units: [0, 4], attack: true } });
  const [x = 0, z = 0] = (given[1]?.move?.to_cm ?? []) as number[];
  expect(Math.hypot(x / 100 - 128, z / 100 - 215)).toBeLessThan(2);

  // Nothing waits any longer, so a click moves the camera again.
  await page.waitForTimeout(400);
  await page.mouse.click(second.x, second.y);
  await page.waitForTimeout(50);
  const pose = await camera(page);
  expect(Math.hypot(pose.x - 128, pose.z - 215)).toBeLessThan(1.5);
  expect(await selected(page)).toEqual([0, 4]);
  await step(page, 1);
  expect(await orders(page)).toHaveLength(2);
  expect(problems).toEqual([]);
});

test("a second click of an order that waited lets each go as fast as it can", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.select([0, 4]));
  const before = await camera(page);
  const at = await onMinimap(page, [60, 200]);
  await page.keyboard.press("f");
  await page.mouse.dblclick(at.x, at.y);
  await step(page, 1);
  const [first, second] = (await orders(page)).map(({ move }) => move);
  expect(first).toMatchObject({ units: [0, 4], attack: true, together: true });
  expect(second).toMatchObject({ units: [0, 4], attack: true, to_cm: first?.to_cm });
  expect(second).not.toHaveProperty("together");
  expect(await camera(page)).toEqual(before);

  await page.waitForTimeout(400);
  await page.keyboard.press("j");
  await page.mouse.click(at.x, at.y);
  await step(page, 1);
  expect((await orders(page)).slice(2)).toEqual([
    { patrol: expect.objectContaining({ units: [0, 4] }) },
  ]);
  expect(await camera(page)).toEqual(before);
  expect(problems).toEqual([]);
});

test("the tools for trenches and bunkers stay in use", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  const engineers =
    (await entities(page)).find(({ kind }) => kind === "engineer_squad")?.unit ?? -1;
  await page.evaluate((unit) => {
    window.rts?.select([unit]);
    window.rts?.camera({ x: 100, z: 176, distance: 42, heading: 0 });
  }, engineers);
  const at = await onMinimap(page, [140, 200]);
  await page.keyboard.press("t");
  await page.mouse.click(800, 300);
  await page.mouse.click(900, 400);
  await expect(page.locator("#trench")).toContainText("to dig");
  const text = await page.locator("#trench").textContent();
  await page.mouse.click(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button: "right" });
  expect(await page.evaluate(() => window.rts?.planning())).toBe(true);
  await expect(page.locator("#trench")).toContainText(text?.match(/^\d+ m to dig/)?.[0] ?? "?");

  await placeBunker(page);
  await page.mouse.click(at.x, at.y);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(page.getByRole("button", { name: /Bunker$/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await step(page, 3);
  expect(await page.evaluate(() => window.rts?.structures())).toEqual([]);
  expect(await selected(page)).toEqual([engineers]);
  expect(problems).toEqual([]);
});

test("the wheel zooms over it, and the edge of the screen behind it does nothing", async ({
  page,
}) => {
  await openAt(page, "sandbox", 1);
  const before = await camera(page);
  const box = await page.locator("#minimap").boundingBox();
  if (!box) throw new Error("there is no minimap");
  // Its last pixels are close enough to the edge to move the camera otherwise.
  await page.mouse.move(box.x + box.width - 1, box.y + box.height / 2);
  await page.waitForTimeout(400);
  expect(await camera(page)).toEqual(before);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(600);
  const { distance = 0 } = await page.evaluate(() => window.rts?.camera({}) ?? { distance: 0 });
  expect(distance).toBeGreaterThan(75);
  await page.mouse.move(1599, 400);
  await page.waitForTimeout(400);
  expect((await camera(page)).x).toBeGreaterThan(before.x + 1);
});

test("a drag that began on the field goes on across it", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 176, distance: 95, heading: 0 }));
  await page.waitForTimeout(500);
  const before = await camera(page);
  await page.mouse.move(100, 100);
  await page.mouse.down();
  await page.mouse.move(1480, 780, { steps: 6 });
  await expect(page.locator("#box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("#box")).toBeHidden();
  expect((await selected(page)).length).toBeGreaterThan(3);
  expect(await camera(page)).toEqual(before);
});

test("the ground is painted only where it changed, and units a few times a second", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const { putImageData, drawImage } = CanvasRenderingContext2D.prototype;
    const counts = { cells: 0, draws: 0 };
    Object.assign(window, { counts });
    CanvasRenderingContext2D.prototype.putImageData = function (...args: unknown[]) {
      counts.cells += Number(args[5]) * Number(args[6]);
      return Reflect.apply(putImageData, this, args);
    };
    CanvasRenderingContext2D.prototype.drawImage = function (...args: unknown[]) {
      counts.draws++;
      return Reflect.apply(drawImage, this, args);
    };
  });
  await openAt(page, "sandbox", 1);
  const during = (work: () => Promise<unknown>) =>
    page.evaluate(`(async () => {
      const before = { ...window.counts };
      await (${work})();
      await new Promise((done) => setTimeout(done, 1000));
      const { cells, draws } = window.counts;
      return { cells: cells - before.cells, draws: draws - before.draws };
    })()`) as Promise<{ cells: number; draws: number }>;

  const calm = await during(async () => {});
  expect(calm.cells).toBe(0);
  expect(calm.draws).toBeGreaterThan(3);
  expect(calm.draws).toBeLessThanOrEqual(20);
  const shelled = await during(async () => {
    const at_cm: [number, number] = [6000, 21500];
    await window.rts?.command(0, { explode: { at_cm, radius_cm: 520, depth_cm: 200 } });
    await window.rts?.step(1);
  });
  expect(shelled.cells).toBeGreaterThan(60);
  // A chunk has 1024 cells, and the whole map 64 of those.
  expect(shelled.cells).toBeLessThan(800);
});

test("screenshots", async ({ page }, info) => {
  for (const [scenario, ticks, pose] of [
    ["hold-the-gap", 2_600, {}],
    ["sandbox", 1, { x: 118, z: 176, distance: 95 }],
    ["big-battle", 560, { x: 130, z: 128, distance: 105 }],
  ] as const) {
    const problems = await openAt(page, scenario, ticks);
    await page.evaluate((pose) => window.rts?.camera(pose), pose);
    for (const [width, height] of [
      [1600, 900],
      [1920, 1080],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(700);
      await page.screenshot({ path: info.outputPath(`${scenario}-${width}.png`) });
    }
    expect(problems).toEqual([]);
  }
});

test("it always shows how far the selected units can shoot", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  const unit = 3;
  const own = (await entities(page)).filter((e) => e.unit === unit);
  /** Points this far outside of what they reach, or inside, all round them. */
  const around = (off: number) =>
    page.evaluate((off) => {
      const [x, z] = [126, 190];
      const points: Point[] = [];
      for (let turn = 0; turn < 40; turn++) {
        const [dx, dz] = [Math.sin(turn / 6.4), Math.cos(turn / 6.4)];
        for (let far = 20; far < 90; far += 0.25) {
          const at: Point = [x + far * dx, z + far * dz];
          if (Math.abs((window.rts?.outside("now", ...at) ?? 0) - off) < 0.13) {
            points.push(at);
            break;
          }
        }
      }
      return points.filter(([x, z]) => x > 2 && z > 2 && x < 254 && z < 254);
    }, off);
  /** How many of some points are amber. */
  const lit = async (points: Point[]) => {
    const field = await layer(page, "field");
    return points.filter((at) => {
      const [r = 0, , b = 0] = pixel(field, at);
      return r > 150 && b < 110;
    }).length;
  };
  expect(own).toHaveLength(8);
  await page.evaluate((unit) => window.rts?.select([unit]), unit);
  await redrawn(page);
  const [edge, inside, outside] = [await around(0.6), await around(-8), await around(8)];
  expect(edge.length).toBeGreaterThan(30);
  expect(await lit(edge)).toBeGreaterThan(edge.length * 0.9);
  expect(await lit(inside)).toBeLessThan(3);
  expect(await lit(outside)).toBeLessThan(3);
  await page.locator("#minimap").screenshot({ path: info.outputPath("range.png") });

  await page.evaluate(() => window.rts?.select([]));
  await redrawn(page);
  expect(await lit(edge)).toBeLessThan(3);
  expect(problems).toEqual([]);
});
