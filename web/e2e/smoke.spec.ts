import { expect, type Page, test } from "@playwright/test";
import { cameraStill, openAt } from "./battle.ts";

/** Who there is in the scenario `take-the-gap`, and how many clouds each lays. */
const [LEFT, MIDDLE, RIGHT, MORTAR] = [3, 4, 5, 6];
const [BY_HAND, BY_MORTAR] = [2, 3];

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const select = (page: Page, ...units: number[]) =>
  page.evaluate((units) => window.rts?.select(units), units);
const smoke = (page: Page) => page.evaluate(() => window.rts?.smoke());
const smokeAt = (page: Page, x: number, z: number) =>
  page.evaluate(([x, z]) => window.rts?.smokeAt(x, z), [x, z] as const);
/** What was heard of smoke so far, and how loud it hisses now. */
const sounds = (page: Page) =>
  page.evaluate(() => {
    const { heard, loops } = window.rts?.sounds() ?? {};
    return {
      thrown: heard?.throw ?? 0,
      popped: heard?.["smoke-pop"] ?? 0,
      hiss: loops?.["smoke-hiss"] ?? 0,
    };
  });
const sign = (page: Page) => page.locator("#sign");
const button = (page: Page) => page.getByRole("button", { name: "Lay smoke" });
/** The first one, as grenades have one too. */
const countdown = (page: Page) => page.locator(".order .wait").first();

async function battlefield(page: Page): Promise<string[]> {
  const problems = await openAt(page, "take-the-gap", 1);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 172, distance: 90, heading: 0 }));
  await cameraStill(page);
  return problems;
}

/** All sounds are there, and the page may play them. */
async function listening(page: Page): Promise<void> {
  await page.keyboard.press("KeyH");
  await expect
    .poll(() => page.evaluate(() => window.rts?.sounds()))
    .toMatchObject({ state: "running", loading: 0, missing: [] });
}

async function pointAt(page: Page, x: number, z: number): Promise<{ x: number; y: number }> {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  if (!at) throw new Error(`${x}, ${z} is not in view`);
  await page.mouse.move(at.x, at.y);
  return at;
}

async function click(page: Page): Promise<void> {
  await page.mouse.down();
  await page.mouse.up();
}

/** Every order for smoke so far. One comes only after the simulation was asked. */
async function orders(page: Page): Promise<Record<string, unknown>[]> {
  await step(page, 1);
  const replay = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}");
  return replay.commands.flatMap(
    ({ action }: { action: Record<string, unknown> }) => action.smoke ?? [],
  );
}

test("the nearest squad throws smoke where the player clicks, and has to wait then", async ({
  page,
}, info) => {
  const problems = await battlefield(page);
  await select(page, LEFT, MIDDLE, RIGHT);
  await expect(countdown(page)).toHaveText("3/3");
  await page.keyboard.press("r");
  await expect(button(page)).toHaveAttribute("aria-pressed", "true");
  await pointAt(page, 140, 160);
  await expect(sign(page)).toHaveAttribute("data-says", "smoke");
  await expect(sign(page)).toHaveText("Drag to turn");
  await expect.poll(async () => (await smoke(page))?.plan).toMatchObject({ unit: RIGHT });
  const plan = (await smoke(page))?.plan;
  expect(plan?.places).toHaveLength(BY_HAND);
  await page.screenshot({ path: info.outputPath("before.png") });
  await click(page);
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  const [order, ...others] = await orders(page);
  expect(others).toEqual([]);
  expect(order).toMatchObject({ units: [LEFT, MIDDLE, RIGHT] });
  expect((await smoke(page))?.plan).toBeUndefined();
  await expect(countdown(page)).toHaveText("2/3");

  // Whoever throws is seen to do it.
  await page.evaluate(() => window.rts?.resume());
  const throwers = () =>
    page.evaluate(
      () => window.rts?.state().entities.filter(({ doing }) => doing === "throw").length,
    );
  await expect.poll(throwers, { intervals: [50] }).toBeGreaterThan(0);
  await expect.poll(async () => (await smoke(page))?.drawn.length).toBe(BY_HAND);
  await expect.poll(async () => (await smokeAt(page, 140, 160))?.inside).toBeGreaterThan(1.5);
  await page.evaluate(() => window.rts?.pause());
  await page.evaluate(() => window.rts?.rendered());
  // It stands where it was shown to stand before the click.
  const known = (await smoke(page))?.known ?? [];
  for (const { x, z } of plan?.places ?? []) {
    expect(Math.min(...known.map((it) => Math.hypot(it.x - x, it.z - z)))).toBeLessThan(0.1);
  }
  await page.screenshot({ path: info.outputPath("after.png") });

  // With only that one selected the button counts down, and so does the sign.
  await select(page, RIGHT);
  await expect(countdown(page)).toHaveText(/^5\d s$/);
  await page.keyboard.press("r");
  await expect(sign(page)).toHaveText(/^Ready in 5\d s$/);
  await expect(sign(page)).toHaveAttribute("data-says", "no-way");
  await click(page);
  expect(await orders(page)).toHaveLength(1);
  await expect(button(page), "the tool stays").toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  expect(problems).toEqual([]);
});

test("a drag turns the smoke, and a place too far away is refused", async ({ page }) => {
  const problems = await battlefield(page);
  await select(page, MIDDLE);
  await button(page).click();
  await pointAt(page, 128, 140);
  await expect(sign(page)).toHaveText("Too far away");
  await click(page);
  expect(await orders(page)).toEqual([]);

  const at = await pointAt(page, 128, 162);
  await expect(sign(page)).toHaveText("Drag to turn");
  const across = async () => {
    const [a, b] = (await smoke(page))?.plan?.places ?? [];
    return Math.abs((a?.x ?? 0) - (b?.x ?? 0)) - Math.abs((a?.z ?? 0) - (b?.z ?? 0));
  };
  // Two clouds, six metres apart.
  await expect.poll(across, "across the way there").toBeGreaterThan(5);
  await page.mouse.down();
  await page.mouse.move(at.x + 120, at.y, { steps: 4 });
  await expect(sign(page)).toHaveText("Let go");
  await expect.poll(across, "across the way of the drag").toBeLessThan(-5);
  await page.mouse.up();
  await expect.poll(() => orders(page)).toHaveLength(1);
  const [order] = await orders(page);
  expect(order).toMatchObject({ units: [MIDDLE], towards_cm: expect.any(Array) });
  expect(problems).toEqual([]);
});

test("a mortar lays it from far away, and it can be heard", async ({ page }, info) => {
  const problems = await battlefield(page);
  // Sounds need a click.
  await page.mouse.click(800, 200);
  await select(page, MORTAR);
  await page.keyboard.press("r");
  await pointAt(page, 128, 140);
  await expect(sign(page)).toHaveText("Drag to turn");
  await click(page);
  await expect.poll(() => orders(page)).toHaveLength(1);
  const from = await page.evaluate(() => window.rts?.state().tick ?? 0);
  await page.evaluate(() => window.rts?.resume(2));
  await expect
    .poll(async () => (await smoke(page))?.drawn.length, { timeout: 15_000 })
    .toBe(BY_MORTAR);
  const to = await page.evaluate(() => window.rts?.state().tick ?? 0);
  // Its three shells come two seconds after each other.
  expect(to - from).toBeGreaterThan(120);
  await expect.poll(() => page.evaluate(() => window.rts?.sounds().heard.mortar)).toBe(BY_MORTAR);
  await page.screenshot({ path: info.outputPath("mortar.png") });
  expect(problems).toEqual([]);
});

test("smoke of the enemy is known to those who see it, and to nobody else", async ({ page }) => {
  const problems = await battlefield(page);
  // Behind the gap, where nobody of ours can look.
  await page.evaluate(() =>
    window.rts?.command(1, {
      smoke: { units: [1], at_cm: [12000, 10000], towards_cm: [12000, 0] },
    }),
  );
  await step(page, 100);
  expect(await smoke(page)).toMatchObject({ known: [], drawn: [] });
  expect((await smokeAt(page, 120, 100))?.inside).toBeLessThan(-7);

  // The same without fog.
  await openAt(page, "take-the-gap", 1, { fog: false });
  await page.evaluate(() =>
    window.rts?.command(1, {
      smoke: { units: [1], at_cm: [12000, 10000], towards_cm: [12000, 0] },
    }),
  );
  await step(page, 120);
  const all = (await smoke(page))?.known ?? [];
  expect(all.map(({ own, by, left }) => ({ own, by, left }))).toEqual(
    Array(BY_HAND).fill({ own: false, by: undefined, left: undefined }),
  );
  expect((await smokeAt(page, 120, 100))?.inside).toBeGreaterThan(1);
  // None of it is left in another battle.
  await openAt(page, "take-the-gap", 1);
  expect(await smoke(page)).toMatchObject({ known: [], drawn: [] });
  expect((await smokeAt(page, 120, 100))?.inside).toBeLessThan(-7);
  expect(problems).toEqual([]);
});

test("smoke is heard from the throw until it has come out, but not in a pause or another battle", async ({
  page,
}) => {
  const problems = await battlefield(page);
  await listening(page);
  await page.evaluate(
    (unit) => window.rts?.command(0, { smoke: { units: [unit], at_cm: [14_000, 16_000] } }),
    RIGHT,
  );
  await page.evaluate(() => window.rts?.resume());
  await expect
    .poll(async () => (await sounds(page)).thrown, { timeout: 15_000, intervals: [50] })
    .toBeGreaterThan(0);
  expect((await sounds(page)).popped, "it is still in the air").toBe(0);
  await expect.poll(async () => (await sounds(page)).popped).toBeGreaterThan(0);
  const hiss = async () => (await sounds(page)).hiss;
  await expect.poll(hiss).toBeGreaterThan(0);
  await page.evaluate(() => window.rts?.pause());
  await expect.poll(hiss).toBe(0);
  await page.evaluate(() => window.rts?.resume());
  await expect.poll(hiss).toBeGreaterThan(0);

  await page.evaluate(() => window.rts?.load("take-the-gap"));
  await page.evaluate(() => window.rts?.resume());
  await expect.poll(hiss).toBe(0);
  await page.waitForTimeout(1000);
  expect(await sounds(page)).toEqual({ thrown: 0, popped: 0, hiss: 0 });
  expect(problems).toEqual([]);
});

test("smoke of the enemy is only heard where it is seen, and their throws never", async ({
  page,
}) => {
  for (const fog of [true, false]) {
    const problems = await openAt(page, "take-the-gap", 1, { fog });
    await listening(page);
    await page.evaluate(async () => {
      // Behind the gap, where nobody of ours can look. The camera can.
      window.rts?.camera({ x: 120, z: 100, distance: 50, heading: 0 });
      await window.rts?.command(1, {
        smoke: { units: [1], at_cm: [12_000, 10_000], towards_cm: [12_000, 0] },
      });
      await window.rts?.resume(2);
    });
    const spread = async () => (await smokeAt(page, 120, 100))?.inside ?? 0;
    if (fog) {
      await page.waitForFunction(() => (window.rts?.state().tick ?? 0) > 200);
      expect(await sounds(page)).toEqual({ thrown: 0, popped: 0, hiss: 0 });
    } else {
      await expect.poll(async () => (await sounds(page)).popped).toBeGreaterThan(0);
      await expect.poll(async () => (await sounds(page)).hiss).toBeGreaterThan(0);
      await expect.poll(spread).toBeGreaterThan(1);
      expect((await sounds(page)).thrown).toBe(0);
    }
    expect(problems).toEqual([]);
  }
});

test("the countdown on the button has room beside the others", async ({ page }, info) => {
  await battlefield(page);
  await page.evaluate(() =>
    window.rts?.command(0, { smoke: { units: [6], at_cm: [12800, 14000] } }),
  );
  await step(page, 200);
  for (const [width, height] of [
    [1024, 640],
    [1280, 720],
    [1920, 1080],
  ] as const) {
    await page.setViewportSize({ width, height });
    await select(page, MORTAR);
    await expect(countdown(page)).toHaveText(/ s$/);
    const [words, next] = await page.evaluate(() => {
      const box = (part: string) => document.querySelector(part)?.getBoundingClientRect();
      const all = [...document.querySelectorAll(".orders .order:not([hidden])")];
      const after = all[all.findIndex((one) => one.querySelector(".wait")) + 1];
      return [box(".order .wait"), after?.querySelector(".icon")?.getBoundingClientRect()];
    });
    await page.screenshot({ path: info.outputPath(`${width}.png`) });
    expect(words?.width, `${width}`).toBeGreaterThan(5);
    expect(words?.right, `${width}`).toBeLessThan(next?.left ?? 0);
  }
});

test("a post that the enemy holds can be taken", async ({ page }, info) => {
  const problems = await openAt(page, "take-the-gap", 1);
  await expect(page.locator("#battle")).toContainText("The enemy holds the post");
  await expect(page.locator("#battle")).toContainText("Take the post in the gap");
  await expect(page.locator(".time"), "nobody else comes").toBeHidden();
  // It begins with those whom the player has, and not at the post.
  expect((await page.evaluate(() => window.rts?.camera({})))?.z).toBeGreaterThan(175);
  await openAt(page, "take-the-gap-smoke", 2450);
  await page.evaluate(() => window.rts?.resume(4));
  // The last enemy falls in the bunker, and that can be seen before the card lies over it.
  const decided = await page.waitForFunction(() => {
    const hidden = (id: string) => document.getElementById(id)?.hidden;
    return hidden("battle") ? { card: !hidden("outcome"), at: performance.now() } : false;
  });
  const { card, at } = (await decided.jsonValue()) as { card: boolean; at: number };
  expect(card, "nothing lies over the end of the fight").toBe(false);
  // The key for smoke is also the one for another battle. Whoever is just laying some
  // does not mean that.
  await page.waitForFunction(() => {
    if (document.querySelector<HTMLElement>("#outcome")?.hidden) return false;
    dispatchEvent(new KeyboardEvent("keydown", { code: "KeyR" }));
    return true;
  });
  expect(await page.evaluate((at) => performance.now() - at, at)).toBeGreaterThan(1500);
  await page.waitForTimeout(1200);
  await expect(page.locator("#outcome")).toBeVisible();
  await expect(page.locator("#outcome")).toContainText("You took the post");
  await page.screenshot({ path: info.outputPath("taken.png") });
  await page.keyboard.press("KeyR");
  await expect(page.locator("#outcome")).toBeHidden();
  await expect(page.locator("#battle")).toContainText("The enemy holds the post");
  expect(problems).toEqual([]);
});
