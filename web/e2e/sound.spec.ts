import { expect, type Page, test } from "@playwright/test";
import type { SoundName } from "../src/audio/catalogue.ts";
import { open, openAt } from "./battle.ts";

declare global {
  interface Window {
    /** Whether the page has asked for speakers, and which it got. */
    speakers?: string | object | undefined;
  }
}

const sounds = (page: Page) => page.evaluate(() => window.rts?.sounds());
const heard = async (page: Page, sound: SoundName) => (await sounds(page))?.heard[sound] ?? 0;
const kept = (page: Page) => page.evaluate(() => localStorage.getItem("sound"));

/** All files are there, and the player has touched the page. */
async function ready(page: Page): Promise<void> {
  await page.keyboard.press("KeyH");
  await expect.poll(() => sounds(page)).toMatchObject({ state: "running", loading: 0 });
}

test("nothing is asked of the speakers before the player does something", async ({ page }) => {
  const problems = await open(page, "skirmish");
  await expect.poll(async () => (await sounds(page))?.loading).toBe(0);
  await page.waitForTimeout(1500);
  expect(await sounds(page)).toMatchObject({ state: "off", missing: [], playing: [], heard: {} });
  await page.keyboard.press("KeyH");
  await expect.poll(async () => (await sounds(page))?.state).toBe("running");
  await expect.poll(() => heard(page, "rifle"), { timeout: 20_000 }).toBeGreaterThan(3);
  expect(problems).toEqual([]);
});

test("nothing is played into the void before the speakers are there", async ({ page }) => {
  // They take a tenth of a second. Here it is a whole one.
  await page.addInitScript(() => {
    const connect = AudioContext.prototype.setSinkId;
    AudioContext.prototype.setSinkId = async function (sink) {
      window.speakers = "asked for";
      await new Promise((done) => setTimeout(done, 1000));
      await connect.call(this, sink);
      window.speakers = this.sinkId;
    };
  });
  const problems = await openAt(page, "sandbox", 1);
  await expect.poll(async () => (await sounds(page))?.loading).toBe(0);
  const select = (nth: number) =>
    page.evaluate((nth) => {
      const units = window.rts?.state().entities.filter((e) => e.owner === 0) ?? [];
      window.rts?.select([[...new Set(units.map((e) => e.unit ?? 0))][nth] ?? 0]);
    }, nth);
  await page.keyboard.press("KeyH");
  await select(0);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.speakers)).toBe("asked for");
  expect(await sounds(page)).toMatchObject({ state: "off", playing: [], heard: {} });

  await expect.poll(async () => (await sounds(page))?.state).toBe("running");
  // The ones that the computer uses for everything else.
  expect(await page.evaluate(() => window.speakers)).toBe("");
  await select(1);
  await expect.poll(async () => Object.keys((await sounds(page))?.heard ?? {})).not.toEqual([]);
  expect(problems).toEqual([]);
});

test("digging and shots are heard", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await ready(page);
  await page.evaluate(async () => {
    const rts = window.rts;
    if (!rts) return;
    const unit = rts.state().entities.find((e) => e.kind === "engineer_squad")?.unit ?? -1;
    rts.camera({ x: 100, z: 176, distance: 42, heading: 0 });
    const line_cm: [number, number][] = [
      [9_700, 17_300],
      [10_700, 18_000],
    ];
    await rts.command(0, { dig: { units: [unit], line_cm } });
    await rts.resume();
  });
  await expect.poll(() => heard(page, "dig"), { timeout: 20_000 }).toBeGreaterThan(1);
  // Someone to shoot at, right beside them.
  await page.evaluate(() =>
    window.rts?.command(1, { spawn: { kind: "rifle_squad", at_cm: [10_200, 15_200] } }),
  );
  await expect.poll(() => heard(page, "rifle"), { timeout: 20_000 }).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test("explosions are heard, and M silences them", async ({ page }) => {
  const problems = await openAt(page, "big-battle", 200);
  await ready(page);
  await page.evaluate(async () => {
    window.rts?.camera({ x: 128, z: 128, distance: 60 });
    await window.rts?.resume();
  });
  const explosions = () => heard(page, "explosion");
  await expect.poll(explosions, { timeout: 20_000 }).toBeGreaterThan(0);
  expect((await sounds(page))?.playing.map(({ sound }) => sound)).toContain("explosion");

  await page.keyboard.press("KeyM");
  expect(await sounds(page)).toMatchObject({ muted: true, playing: [] });
  await expect.poll(async () => (await sounds(page))?.state).toBe("suspended");
  const before = (await sounds(page))?.heard;
  await page.waitForTimeout(3000);
  expect((await sounds(page))?.heard).toEqual(before);

  await page.keyboard.press("KeyM");
  await expect.poll(async () => (await sounds(page))?.state).toBe("running");
  await expect.poll(explosions, { timeout: 20_000 }).toBeGreaterThan(before?.explosion ?? 0);
  expect(problems).toEqual([]);
});

test("loops fall silent while the battle is paused", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await ready(page);
  const wind = async () => (await sounds(page))?.loops.wind ?? 0;
  await page.evaluate(() => window.rts?.resume());
  await expect.poll(wind).toBeGreaterThan(0);
  await page.evaluate(() => window.rts?.pause());
  await expect.poll(wind).toBe(0);
  expect(problems).toEqual([]);
});

test("nothing is heard while the tab is hidden", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await ready(page);
  const hide = (hidden: boolean) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  const state = async () => (await sounds(page))?.state;
  await hide(true);
  await expect.poll(state).toBe("suspended");
  await hide(false);
  await expect.poll(state).toBe("running");
  expect(problems).toEqual([]);
});

test("the player hears what the page answers", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await ready(page);
  await page.evaluate(() => {
    const rts = window.rts;
    rts?.camera({ x: 100, z: 176, distance: 42, heading: 0 });
    const kind = "engineer_squad";
    rts?.select([rts.state().entities.find((e) => e.kind === kind)?.unit ?? -1]);
  });
  await expect.poll(() => heard(page, "ui-select")).toBe(1);
  await page.waitForTimeout(700);
  await page.mouse.click(900, 420, { button: "right" });
  await expect.poll(() => heard(page, "ui-order")).toBe(1);
  await page.evaluate(() => window.rts?.select([]));
  // Nobody is there who could dig.
  await page.keyboard.press("KeyT");
  await expect.poll(() => heard(page, "ui-refused")).toBe(1);
  expect(problems).toEqual([]);
});

test("the volume is set at the top right and remembered", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  const button = page.getByRole("button", { name: "Sound", exact: true });
  const slider = page.getByRole("slider", { name: "Volume" });
  await expect(slider).toBeHidden();
  await page.screenshot({ path: info.outputPath("closed.png") });
  await button.click();
  await expect(slider).toBeVisible();
  await expect(button).toHaveAttribute("aria-expanded", "true");
  const at = await slider.boundingBox();
  if (!at) throw new Error("the slider is nowhere");
  await page.mouse.click(at.x + at.width * 0.25, at.y + at.height / 2);
  const { volume = 0 } = (await sounds(page)) ?? {};
  expect(volume).toBeGreaterThan(15);
  expect(volume).toBeLessThan(35);
  await page.screenshot({ path: info.outputPath("open.png") });
  // The keys still move the camera and give orders.
  await page.keyboard.press("KeyM");
  expect(await sounds(page)).toMatchObject({ muted: true, volume });
  await page.screenshot({ path: info.outputPath("muted.png") });
  expect(JSON.parse((await kept(page)) ?? "")).toEqual({ volume, muted: true });

  await page.mouse.click(400, 600);
  await expect(slider).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => window.rts !== undefined);
  expect(await sounds(page)).toMatchObject({ muted: true, volume });
  // Turning it up is reason enough to be heard again.
  await button.click();
  await slider.focus();
  await page.keyboard.press("End");
  expect(await sounds(page)).toMatchObject({ muted: false, volume: 100 });
  expect(problems).toEqual([]);
});
