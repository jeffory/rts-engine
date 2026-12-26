import { expect, type Page, test } from "@playwright/test";
import type { SoundName } from "../src/audio/catalogue.ts";
import { openAt } from "./battle.ts";

type Point = [x: number, z: number];

const lines = (page: Page) => page.locator("#alerts button");
const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
/** Until the page shows what the key did. */
const press = async (page: Page, key: string) => {
  await page.keyboard.press(key);
  await page.evaluate(() => window.rts?.rendered());
};
/** Everything that was said in this battle, the last one first. */
const said = (page: Page) =>
  page.evaluate(() => window.rts?.alerts().map(({ kind }) => kind) ?? ["?"]);
const look = async (page: Page, [x, z]: Point) => {
  await page.evaluate(([x, z]) => window.rts?.camera({ x, z, distance: 74, heading: 0 }), [
    x,
    z,
  ] as const);
  // What is on the screen is known after the next frame.
  await page.evaluate(() => window.rts?.rendered());
};
const camera = (page: Page) => page.evaluate(() => window.rts?.camera({}) ?? { x: 0, z: 0 });
const away = async (page: Page, [x, z]: Point) => {
  const pose = await camera(page);
  return Math.hypot(pose.x - x, pose.z - z);
};
const spawn = (page: Page, player: number, kind: string, [x, z]: Point) =>
  page.evaluate(
    ([player, kind, x, z]) =>
      window.rts?.command(player, { spawn: { kind, at_cm: [x * 100, z * 100] } }),
    [player, kind, x, z] as const,
  );

/** A corner of the sandbox where nobody can shoot at anybody else, and its other end. */
const CORNER: Point = [12, 225];
const FAR: Point = [225, 220];
const HOME: Point = [128, 150];

/** One of our squads and those who attack it, 40 metres apart. */
async function ambush(page: Page, [x, z]: Point, foes: readonly string[]): Promise<void> {
  await spawn(page, 0, "rifle_squad", [x, z]);
  for (const [i, kind] of foes.entries()) await spawn(page, 1, kind, [x + 10 * i, z - 40]);
}

test("an attack elsewhere is said once, and leads there", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, HOME);
  await expect(lines(page)).toHaveCount(0);
  await ambush(page, CORNER, ["rifle_squad"]);
  // They walk to nowhere, so all that comes is the fight.
  await step(page, 120);
  const attack = lines(page).filter({ hasText: "Under attack" });
  await expect(attack).toHaveCount(1);
  await expect(attack).toContainText("1 rifle squad");
  await page.screenshot({ path: info.outputPath("attack.png") });
  const before = (await said(page)).filter((kind) => kind === "attack");
  expect(before).toHaveLength(1);
  for (let i = 0; i < 4; i++) await step(page, 40);
  expect((await said(page)).filter((kind) => kind === "attack")).toHaveLength(1);

  await attack.click();
  await expect.poll(() => away(page, CORNER)).toBeLessThan(12);
  // Whoever looks at it needs no words for it.
  await expect(attack).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("nothing is said about what is on the screen", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, [CORNER[0], CORNER[1] - 15]);
  await ambush(page, CORNER, ["machine_gun_squad", "machine_gun_squad"]);
  for (let i = 0; i < 15; i++) await step(page, 40);
  const left = await page.evaluate(
    ([x, z]) =>
      window.rts
        ?.state()
        .entities.filter((e) => e.owner === 0 && Math.hypot((e.x ?? 0) - x, (e.z ?? 0) - z) < 60)
        .length,
    CORNER,
  );
  expect(left, "the squad was lost before our eyes").toBe(0);
  expect(await said(page)).toEqual([]);
  await expect(lines(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a loss stands out by more than its colour", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, HOME);
  await ambush(page, CORNER, ["machine_gun_squad", "machine_gun_squad"]);
  for (let i = 0; i < 15; i++) await step(page, 40);
  const lost = lines(page).filter({ hasText: "Lost" });
  await expect(lost).toHaveCount(1);
  await expect(lost).toContainText("1 rifle squad");
  // What they went through before is over.
  await expect(lines(page).filter({ hasText: "Under attack" })).toHaveCount(0);

  await ambush(page, FAR, ["rifle_squad"]);
  await step(page, 120);
  const attack = lines(page).filter({ hasText: "Under attack" });
  await expect(attack).toHaveCount(1);
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("loss.png") });
  const looks = (line: typeof lost) =>
    line.evaluate((element) => {
      const { clipPath, backgroundColor } = getComputedStyle(element);
      const size = Number.parseFloat(
        getComputedStyle(element.querySelector("b") ?? element).fontSize,
      );
      return { shape: clipPath, filled: backgroundColor, size };
    });
  const [grave, plain] = [await looks(lost), await looks(attack)];
  expect(grave.shape).not.toBe(plain.shape);
  expect(grave.filled).not.toBe(plain.filled);
  expect(grave.size).toBeGreaterThan(plain.size);
  expect(problems).toEqual([]);
});

test("C goes to the last alert, then to the one before", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, HOME);
  // Nothing has happened yet.
  await press(page, "KeyC");
  expect(await away(page, HOME)).toBeLessThan(1);

  const attacks = lines(page).filter({ hasText: "Under attack" });
  await ambush(page, CORNER, ["rifle_squad"]);
  await step(page, 120);
  await expect(attacks).toHaveCount(1);
  await ambush(page, FAR, ["rifle_squad"]);
  await step(page, 100);
  await expect(attacks).toHaveCount(2);
  // The key is written at the one that it leads to.
  const next = () => page.locator("#alerts button:has(kbd:not([hidden]))");
  await expect(next()).toHaveCount(1);
  await press(page, "KeyC");
  await expect.poll(() => away(page, FAR)).toBeLessThan(12);
  await press(page, "KeyC");
  await expect.poll(() => away(page, CORNER)).toBeLessThan(12);
  await press(page, "KeyC");
  await expect.poll(() => away(page, FAR)).toBeLessThan(12);
  // With Ctrl it is for the browser.
  await press(page, "Control+KeyC");
  await page.waitForTimeout(300);
  expect(await away(page, FAR)).toBeLessThan(12);
  expect(problems).toEqual([]);
});

/** How much red and how much pale there is around a place on the minimap. */
async function onMinimap(page: Page, [x, z]: Point): Promise<{ red: number; pale: number }> {
  // It draws a few times a second.
  await page.waitForTimeout(200);
  return page.evaluate(
    ([x, z]) => {
      const canvas = document.querySelector<HTMLCanvasElement>("#minimap canvas");
      if (!canvas) throw new Error("there is no minimap");
      const { width } = canvas;
      const copy = new OffscreenCanvas(width, width).getContext("2d");
      copy?.drawImage(canvas, 0, 0);
      const [side, metre] = [22, width / 256];
      const data = copy?.getImageData(x * metre - side / 2, z * metre - side / 2, side, side).data;
      const count = { red: 0, pale: 0 };
      for (let i = 0; i < (data?.length ?? 0); i += 4) {
        const [r = 0, g = 0, b = 0, a = 0] = data?.slice(i, i + 4) ?? [];
        if (a < 200) continue;
        if (r > 220 && g < 140 && b < 100) count.red++;
        if (r > 220 && g > 220) count.pale++;
      }
      return count;
    },
    [x, z] as const,
  );
}

test("alerts are marked on the minimap, for as long as their line is there", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, HOME);
  expect(await onMinimap(page, CORNER)).toEqual({ red: 0, pale: 0 });
  await ambush(page, CORNER, ["machine_gun_squad", "machine_gun_squad"]);
  for (let i = 0; i < 15; i++) await step(page, 40);
  await expect(lines(page).filter({ hasText: "Lost" })).toHaveCount(1);
  // Nobody of us is there any more, so all this is the mark.
  const marked = await page.evaluate(() => window.rts?.alerts().find((a) => a.kind === "lost"));
  const place: Point = [marked?.x ?? 0, marked?.z ?? 0];
  expect((await onMinimap(page, place)).red).toBeGreaterThan(30);
  await look(page, place);
  await expect(lines(page)).toHaveCount(0);
  await look(page, HOME);
  expect((await onMinimap(page, place)).red).toBeLessThan(10);
  expect(problems).toEqual([]);
});

test("reinforcements and the post being taken are said", async ({ page }) => {
  const problems = await openAt(page, "skirmish", 0);
  await page.evaluate(() =>
    window.rts?.command(0, { move: { units: [0, 1], to_cm: [1000, 12000] } }),
  );
  // From here neither the post nor where help arrives can be seen.
  await look(page, [12, 20]);
  await step(page, 330);
  const help = lines(page).filter({ hasText: "Reinforcements" });
  await expect(help).toContainText("1 engineer squad");
  const post = lines(page).filter({ hasText: "Enemy on the post" });
  await expect(post).toHaveCount(1);
  await expect(post).toHaveClass(/grave/);
  await step(page, 20);
  await expect(post).toHaveCount(1);
  await post.click();
  await expect.poll(() => away(page, [64, 90])).toBeLessThan(2);

  // Nothing is left of all this in the next battle.
  await page.evaluate(() => window.rts?.load("skirmish"));
  await expect(lines(page)).toHaveCount(0);
  expect(await said(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test("a bunker in danger is said once, and that it fell", async ({ page }, info) => {
  const problems = await openAt(page, "bunker-broken", 400);
  await look(page, [30, 235]);
  const danger = lines(page).filter({ hasText: "Bunker in danger" });
  const fallen = lines(page).filter({ hasText: "Bunker destroyed" });
  const health = () => page.evaluate(() => window.rts?.structures()[0]?.health ?? 0);
  for (let i = 0; i < 60 && (await health()) >= 50; i++) {
    await expect(danger).toHaveCount(0);
    await step(page, 20);
  }
  await expect(danger).toHaveCount(1);
  await expect(danger).toContainText(`${await health()}% left`);
  await expect(danger).toHaveClass(/grave/);
  await page.screenshot({ path: info.outputPath("bunker.png") });
  for (let i = 0; i < 60 && (await health()) > 0; i++) {
    expect((await said(page)).filter((kind) => kind === "bunker")).toHaveLength(1);
    await step(page, 20);
  }
  // This takes the place of the warning.
  await expect(fallen).toHaveCount(1);
  await expect(danger).toHaveCount(0);
  expect(await said(page)).not.toContain("bunker");
  expect(problems).toEqual([]);
});

test("work is reported when all of it is finished", async ({ page }) => {
  const problems = await openAt(page, "more-building", 200);
  await look(page, [220, 220]);
  const runTo = async (tick: number) => {
    const now = await page.evaluate(() => window.rts?.state().tick ?? 0);
    await step(page, tick - now);
  };
  // The first bunker stands, and they have gone on to the next one.
  for (const tick of [500, 760, 1_400, 2_050]) await runTo(tick);
  expect(await said(page)).toEqual([]);
  for (const tick of [2_400, 2_700, 2_800]) await runTo(tick);
  expect(await said(page)).toEqual(["work"]);
  await expect(lines(page)).toContainText("Work finished");
  await expect(lines(page)).toContainText("1 engineer squad");
  await expect(lines(page)).not.toHaveClass(/grave/);
  expect(problems).toEqual([]);
});

test("the beginning of a battle is no news, however it reaches the page", async ({ page }) => {
  // The units of a new battle come first, and a moment later that it has begun.
  await page.addInitScript(() => {
    const { set } = Object.getOwnPropertyDescriptor(Worker.prototype, "onmessage") ?? {};
    Object.defineProperty(Worker.prototype, "onmessage", {
      set(listen: (event: MessageEvent) => void) {
        const late = (event: MessageEvent) =>
          event.data.value?.map_size_m ? setTimeout(listen, 300, event) : listen(event);
        set?.call(this, late);
      },
    });
  });
  const problems = await openAt(page, "sandbox", 1);
  await look(page, [220, 220]);
  await step(page, 20);
  expect(await said(page)).toEqual([]);

  const [between] = await Promise.all([
    page.evaluate(async () => {
      await new Promise((done) => setTimeout(done, 200));
      return window.rts?.alerts().map(({ kind }) => kind);
    }),
    page.evaluate(() => window.rts?.load("more-building")),
  ]);
  expect(between).toEqual([]);
  await look(page, [220, 220]);
  await step(page, 20);
  expect(await said(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test("nobody reports work that they were called away from", async ({ page }) => {
  const problems = await openAt(page, "more-building", 200);
  await look(page, [220, 220]);
  await step(page, 560);
  expect(await page.evaluate(() => window.rts?.structures().filter((s) => s.finished).length)).toBe(
    2,
  );
  await page.evaluate(() => window.rts?.select([0]));
  await press(page, "KeyX");
  await step(page, 100);
  expect(await page.evaluate(() => window.rts?.state().tick)).toBe(860);
  expect(await said(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test("lines wait during a pause, and can be read at four times the speed", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await look(page, HOME);
  // So that nothing else happens meanwhile.
  await ambush(page, CORNER, ["rifle_squad"]);
  await step(page, 120);
  const attack = lines(page).filter({ hasText: "Under attack" });
  await expect(attack).toHaveCount(1);
  await page.waitForTimeout(12_000);
  await expect(attack).toHaveCount(1);

  const tick = () => page.evaluate(() => window.rts?.state().tick ?? 0);
  await ambush(page, FAR, ["rifle_squad"]);
  const from = await tick();
  await page.evaluate(() => window.rts?.resume(4));
  const other = lines(page)
    .filter({ hasText: /Under attack|Lost/ })
    .last();
  await expect.poll(async () => (await said(page)).length).toBeGreaterThan(1);
  await page.waitForTimeout(3_000);
  await expect(other).toBeVisible();
  expect((await tick()) - from).toBeGreaterThan(200);
  expect(problems).toEqual([]);
});

test("alerts are heard, the important ones differently", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  const heard = async (sound: SoundName) =>
    (await page.evaluate(() => window.rts?.sounds()))?.heard[sound] ?? 0;
  await press(page, "KeyM");
  await press(page, "KeyM");
  await expect
    .poll(() => page.evaluate(() => window.rts?.sounds()))
    .toMatchObject({ state: "running", loading: 0 });
  await look(page, HOME);
  await ambush(page, CORNER, ["machine_gun_squad", "machine_gun_squad"]);
  expect(await heard("ui-refused")).toBe(0);
  const calls = await heard("ui-order");
  // The guns need the first 60 to set up.
  await step(page, 100);
  await expect(lines(page).filter({ hasText: "Under attack" })).toHaveCount(1);
  await expect.poll(() => heard("ui-order")).toBe(calls + 1);
  for (let i = 0; i < 14; i++) await step(page, 40);
  await expect(lines(page).filter({ hasText: "Lost" })).toHaveCount(1);
  await expect.poll(() => heard("ui-refused")).toBe(1);
  expect(await heard("ui-order")).toBe(calls + 1);
  expect(problems).toEqual([]);
});
