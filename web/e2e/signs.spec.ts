import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

/** Who and what there is in the scenario. */
const RIFLES = 0;
const ENGINEERS = 1;
const TANK = 3;
const ENEMY = { rifles: 4, tank: 5, car: 6, garrison: 7 };
const PLACES = {
  ground: [141, 148],
  ridge: [128, 128],
  // Nearer to our side than to that of the enemy.
  slope: [128, 133],
  free: [96, 156],
  damaged: [158, 156],
  unfinished: [128, 154],
  trench: [112, 148],
  // Finished, and hit by a shell before the tests begin.
  shelled: [178, 148],
  held: [154, 98],
} as const;
type Place = keyof typeof PLACES;

type Order = Record<string, Record<string, unknown>>;

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const select = (page: Page, ...units: number[]) =>
  page.evaluate((units) => window.rts?.select(units), units);
const sign = (page: Page) => page.locator("#sign");

/** Both sides with a ridge between them that nobody can climb. */
async function battlefield(page: Page): Promise<string[]> {
  // Nobody could see the enemy across it.
  const problems = await openAt(page, "signs", 380, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 136, distance: 105, heading: 0 }));
  await cameraStill(page);
  await page.evaluate(([x, z]) => {
    window.rts?.command(0, {
      explode: { at_cm: [x * 100, z * 100], radius_cm: 180, depth_cm: 55 },
    });
  }, PLACES.shelled);
  await step(page, 2);
  return problems;
}

async function pointAt(page: Page, place: Place | number): Promise<void> {
  const at = await page.evaluate(
    ([unit, [x, z]]) =>
      unit < 0 ? window.rts?.onPage(x, z) : window.rts?.bodies().find((b) => b.unit === unit),
    typeof place === "number" ? ([place, [0, 0]] as const) : ([-1, PLACES[place]] as const),
  );
  if (!at) throw new Error(`${place} is not in view`);
  await page.mouse.move(at.x, at.y);
}

/** Every order given so far, oldest first. */
async function orders(page: Page): Promise<Order[]> {
  await step(page, 1);
  const replay = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}");
  // What an order does not say is not in it.
  return replay.commands.map(({ action: { move, ...others } }: { action: Order }) =>
    move ? { move: { attack: false, ...move } } : others,
  );
}

/** Clicks where the mouse is, and returns the orders that came of it. */
async function click(page: Page, button: "left" | "right"): Promise<Order[]> {
  const before = (await orders(page)).length;
  await page.mouse.down({ button });
  await page.mouse.up({ button });
  const given = (await orders(page)).slice(before);
  // The next click finds everybody as they were.
  if (given.length > 0) await page.keyboard.press("x");
  return given;
}

/** What the sign says at a place, and what the click there then does. */
const CASES: {
  who: number;
  at: Place | number;
  says: string | RegExp;
  does: Order;
  aims?: boolean;
}[] = [
  { who: RIFLES, at: "ground", says: "move", does: { move: { attack: false } } },
  { who: RIFLES, at: "ground", says: "attack-move", does: { move: { attack: true } }, aims: true },
  { who: RIFLES, at: ENEMY.rifles, says: "attack", does: { attack: { target: ENEMY.rifles } } },
  { who: RIFLES, at: ENEMY.tank, says: "attack", does: { attack: { target: ENEMY.tank } } },
  { who: RIFLES, at: "held", says: "attack", does: { attack: { target: ENEMY.garrison } } },
  { who: TANK, at: ENEMY.car, says: "attack", does: { attack: { target: ENEMY.car } }, aims: true },
  { who: RIFLES, at: "free", says: "enter", does: { enter: { structure: 1 } } },
  { who: TANK, at: "free", says: "move", does: { move: { attack: false } } },
  {
    who: ENGINEERS,
    at: "damaged",
    says: /^Repair 60%/,
    does: { resume_building: { structure: 2 } },
  },
  { who: ENGINEERS, at: "unfinished", says: /^Build/, does: { resume_building: { structure: 3 } } },
  { who: ENGINEERS, at: "trench", says: /^Dig/, does: { resume_digging: { trench: 0 } } },
  {
    who: ENGINEERS,
    at: "shelled",
    says: /^Repair \d\d%$/,
    does: { resume_digging: { trench: expect.any(Number) } },
  },
  { who: RIFLES, at: "shelled", says: "move", does: { move: { attack: false } } },
  { who: RIFLES, at: "trench", says: "move", does: { move: { attack: false } } },
  { who: RIFLES, at: "ridge", says: "no-way", does: { move: { to_cm: expect.anything() } } },
];

test("the sign beside the mouse is what the click then orders", async ({ page }) => {
  test.slow();
  const problems = await battlefield(page);
  for (const { who, at, says, does, aims } of CASES) {
    const name = `${who} at ${at}`;
    await select(page, who);
    if (aims) await page.keyboard.press("f");
    await pointAt(page, at);
    if (typeof says === "string") {
      await expect(sign(page), name).toHaveAttribute("data-says", says);
      await expect(sign(page), name).toBeVisible();
      await expect(page.locator("#work"), name).toBeHidden();
    } else {
      await expect(page.locator("#work"), name).toHaveText(says);
      await expect(sign(page), name).toBeHidden();
    }
    const [kind = "", about] = Object.entries(does)[0] ?? [];
    const wanted = { [kind]: { units: [who], queue: false, ...about } };
    expect(await click(page, aims ? "left" : "right"), name).toMatchObject([wanted]);
  }
  expect(problems).toEqual([]);
});

test("the sign can be read at the right edge of the page too", async ({ page }) => {
  await battlefield(page);
  await select(page, RIFLES);
  const width = page.viewportSize()?.width ?? 0;
  for (const x of [width - 200, width - 8]) {
    await page.mouse.move(x, 300);
    await expect(sign(page)).toBeVisible();
    await page.evaluate(() => window.rts?.rendered());
    const box = await sign(page).boundingBox();
    expect((box?.x ?? width) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
    // It does not lie below the mouse either.
    expect(x < (box?.x ?? 0) || x > (box?.x ?? 0) + (box?.width ?? 0)).toBe(true);
  }
});

test("where there is no way, they go as near as they can", async ({ page }) => {
  await battlefield(page);
  await select(page, RIFLES);
  await pointAt(page, "slope");
  await expect(sign(page)).toHaveText("No way there");
  await page.mouse.down({ button: "right" });
  await page.mouse.up({ button: "right" });
  await step(page, 400);
  const near = await page.evaluate(
    ([unit, [x, z]]) =>
      window.rts
        ?.state()
        .entities.filter((e) => e.unit === unit)
        .map((e) => Math.hypot((e.x ?? 0) - x, (e.z ?? 0) - z)),
    [RIFLES, PLACES.slope] as const,
  );
  expect(Math.min(...(near ?? []))).toBeGreaterThan(3);
  expect(Math.max(...(near ?? []))).toBeLessThan(35);
});

test("over an enemy it shows how well they can hurt him, and the best of them counts", async ({
  page,
}, info) => {
  await battlefield(page);
  const pictures = new Map<string, string>();
  const effect = async (harm: string, words: string) => {
    await expect(sign(page)).toHaveAttribute("data-harm", harm);
    await expect(sign(page)).toHaveText(words);
    pictures.set(harm, await sign(page).locator(".icon").last().innerHTML());
    await page.screenshot({ path: info.outputPath(`${harm}.png`) });
  };
  await select(page, RIFLES);
  await pointAt(page, ENEMY.rifles);
  await effect("well", "");
  await pointAt(page, ENEMY.car);
  await effect("little", "Little effect");
  await pointAt(page, ENEMY.tank);
  await effect("nothing", "No effect");
  expect(new Set(pictures.values()).size, "not only another colour").toBe(3);

  await select(page, RIFLES, TANK);
  await effect("well", "");
  await select(page, RIFLES);
  await pointAt(page, "held");
  await effect("well", "Only up close");
  await select(page, RIFLES, TANK);
  await effect("well", "");
});

/** Starts to write down the sign of every frame. Call what this returns to get them. */
async function watch(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const look = () => {
      // After everything else that this frame does.
      setTimeout(() => {
        const { says = "", harm = "" } = window.rts?.sign() ?? {};
        const now = `${says} ${harm}`.trim();
        if (now !== seen.at(-1)) seen.push(now);
      });
      requestAnimationFrame(look);
    };
    look();
  });
  return () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
}

test("never says anything about another enemy than the one below the mouse", async ({ page }) => {
  await battlefield(page);
  await select(page, RIFLES);
  await pointAt(page, ENEMY.rifles);
  await expect(sign(page)).toHaveAttribute("data-harm", "well");
  const seen = await watch(page);
  // At once, without anything between them.
  for (let i = 0; i < 3; i++) {
    await pointAt(page, ENEMY.tank);
    await expect(sign(page)).toHaveAttribute("data-harm", "nothing");
    await pointAt(page, ENEMY.rifles);
    await expect(sign(page)).toHaveAttribute("data-harm", "well");
  }
  // For a frame or so nothing is said about the new one, if it is seen at all.
  const said = (await seen()).filter((now) => now !== "attack");
  expect(said).toEqual(Array.from({ length: 7 }, (_, i) => `attack ${i % 2 ? "nothing" : "well"}`));
});

test("does not flicker while a squad walks by under a mouse that rests", async ({ page }) => {
  await battlefield(page);
  await select(page, RIFLES);
  await page.evaluate(() => window.rts?.camera({ x: 116, z: 98, distance: 42, heading: 0 }));
  await page.waitForTimeout(900);
  const at = await page.evaluate(() => window.rts?.onPage(114.5, 98));
  await page.mouse.move(at?.x ?? 0, at?.y ?? 0);
  await expect(sign(page)).toHaveAttribute("data-says", "move");
  const seen = await watch(page);
  await page.evaluate(async (unit) => {
    await window.rts?.command(1, {
      move: { units: [unit], to_cm: [12000, 9800], queue: false, attack: false },
    });
    await window.rts?.resume(1);
  }, ENEMY.rifles);
  await expect(sign(page)).toHaveAttribute("data-says", "attack");
  await expect(sign(page)).toHaveAttribute("data-says", "move", { timeout: 12_000 });
  await page.waitForTimeout(600);
  const said = (await seen()).filter((now) => now !== "attack");
  expect(said).toEqual(["move", "attack well", "move"]);
});

test("is only there when a click would give an order", async ({ page }, info) => {
  await battlefield(page);
  await pointAt(page, "ground");
  await page.waitForTimeout(200);
  await expect(sign(page), "nobody is selected").toBeHidden();
  expect(await click(page, "right")).toEqual([]);

  await select(page, ENGINEERS);
  await expect(sign(page)).toBeVisible();
  await page.keyboard.press("t");
  await expect(sign(page), "the left button digs").toBeHidden();
  await page.keyboard.press("Escape");
  await expect(sign(page)).toBeVisible();
  const map = await page.locator("#minimap").boundingBox();
  await page.mouse.move((map?.x ?? 0) + 20, (map?.y ?? 0) + 20);
  await expect(sign(page), "over the map").toBeHidden();

  // The distance stands below it.
  await pointAt(page, "ground");
  await page.keyboard.press("f");
  await expect(page.locator("#finder")).toBeVisible();
  const [above, below] = await Promise.all([
    sign(page).boundingBox(),
    page.locator("#finder").boundingBox(),
  ]);
  expect((above?.y ?? 0) + (above?.height ?? 0)).toBeLessThanOrEqual(below?.y ?? 0);
  await page.screenshot({ path: info.outputPath("aiming.png") });
});
