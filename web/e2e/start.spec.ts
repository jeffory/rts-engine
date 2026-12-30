import { expect, type Page, test } from "@playwright/test";
import { noted } from "./battle.ts";

/** Opens the page as a player does, until the field behind the names can be seen. */
async function openStart(page: Page): Promise<string[]> {
  const problems = noted(page);
  await page.goto("/");
  await waiting(page);
  return problems;
}
async function waiting(page: Page): Promise<void> {
  await page.waitForFunction(() => window.rts !== undefined);
  await expect(page.locator("body")).toHaveAttribute("data-where", "start");
  await expect(page.locator("body")).not.toHaveClass(/covered/);
}
const chosen = (page: Page) => page.locator('.start .name[aria-pressed="true"]');
const where = (page: Page) => page.locator("body").getAttribute("data-where");
const state = (page: Page) =>
  page.evaluate(() => {
    const { tick = 0, entities = [] } = window.rts?.state() ?? {};
    const sound = window.rts?.sounds();
    return { tick, count: entities.length, heard: sound?.heard ?? {}, loops: sound?.loops ?? {} };
  });
/** Whether Ctrl and W would close the page without a question. */
const closes = async (page: Page) => {
  await page.keyboard.down("Control");
  const free = await page.evaluate(() =>
    dispatchEvent(new Event("beforeunload", { cancelable: true })),
  );
  await page.keyboard.up("Control");
  return free;
};
const camera = (page: Page) => page.evaluate(() => window.rts?.camera({}));

test("the page offers the battles, and nothing happens before one begins", async ({
  page,
}, info) => {
  const problems = await openStart(page);
  await expect(page).toHaveTitle("Untitled");
  await expect(page.getByRole("heading", { name: "Untitled" })).toBeVisible();
  await expect(chosen(page)).toHaveText("Hold the gap");
  await expect(page.locator(".start")).toContainText("8 waves in 10 minutes");
  await expect(page.locator(".start .names .name")).toHaveText([
    "Hold the gap",
    "Take the gap",
    "Skirmish",
    "Sandbox",
  ]);
  // The names of places stand where the places are.
  const at = await page.evaluate(() => window.rts?.onPage(129, 98));
  const tag = await page.locator(".tag", { hasText: "The gap" }).boundingBox();
  expect(Math.abs((tag?.x ?? 0) - (at?.x ?? -99))).toBeLessThan(30);
  // A click lets the page make sounds. There is nothing to hear all the same.
  await page.mouse.click(1200, 500);
  await page.keyboard.press("Space");
  await page.keyboard.press("KeyF");
  await page.mouse.click(1200, 500, { button: "right" });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath("start.png") });
  const before = await state(page);
  expect(before.tick).toBe(0);
  expect(before.count).toBeGreaterThan(40);
  expect(before.heard).toEqual({});
  expect(Object.values(before.loops).every((level) => level === 0)).toBe(true);
  expect(await page.evaluate(() => window.rts?.alerts().length)).toBe(0);
  const replay = await page.evaluate(() => window.rts?.replay());
  expect(JSON.parse(replay ?? "null")).toMatchObject({ commands: [] });
  for (const part of ["#sight", "#minimap", "#dev"]) await expect(page.locator(part)).toBeHidden();
  // Nor is there anything to lose, so the browser does not ask before the page is closed.
  expect(await closes(page)).toBe(true);
  await page.keyboard.press("KeyK");
  await expect(page.locator("body")).toHaveAttribute("data-where", "settings");
  expect(await closes(page)).toBe(true);
  expect(problems).toEqual([]);
});

test("Begin leads straight into the battle that was behind it", async ({ page }) => {
  const problems = await openStart(page);
  const low = await camera(page);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(900);
  const middle = await camera(page);
  expect(middle?.pitch).toBeGreaterThan((low?.pitch ?? 0) + 3);
  expect(await where(page)).toBe("start");
  expect((await state(page)).tick).toBe(0);
  await expect(page.locator("body")).toHaveAttribute("data-where", "battle");
  expect(await camera(page)).toMatchObject({ x: 128, z: 134, distance: 74, heading: 0 });
  await expect(page.locator("#battle")).toContainText("First wave of 8");
  await expect.poll(async () => (await state(page)).tick).toBeGreaterThan(5);
  await expect(page.locator(".paused")).toBeHidden();
  expect(await closes(page), "now there is something to lose").toBe(false);
  // It stands still behind that question, and the keys belong to it now.
  await expect(page.locator(".paused")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.locator(".paused")).toBeHidden();
  expect(problems).toEqual([]);
});

test("a match can be played against an easier computer, and the page remembers it", async ({
  page,
}, info) => {
  const problems = await openStart(page);
  const how = page.locator('.start .how[aria-pressed="true"]');
  await expect(page.locator(".start .how").first()).toBeHidden();
  await page.getByRole("button", { name: "Skirmish" }).click();
  await expect(how).toHaveText("Normal");
  await page.getByRole("button", { name: "Easier" }).click();
  await expect(how).toHaveText("Easier");
  await waiting(page);
  await expect(page.locator(".start")).toContainText("Comes later, and with fewer");
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("easier.png") });
  const plays = async () => {
    const replay = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "null");
    return replay.scenario.skirmish.sides.map((side: { plays?: string }) => side.plays);
  };
  expect(await plays()).toEqual([undefined, "easier"]);
  // It is the same for the other side, and after the page was closed.
  await page.reload();
  await waiting(page);
  await page.getByRole("button", { name: "Skirmish" }).click();
  await expect(how).toHaveText("Easier");
  const own = page.getByRole("group", { name: "You play" });
  await own.getByRole("button", { name: "Swarm" }).click();
  await waiting(page);
  expect(await plays()).toEqual([undefined, "easier"]);
  await page.getByRole("button", { name: "Normal" }).click();
  await waiting(page);
  expect(await plays()).toEqual([undefined, undefined]);
  expect(problems).toEqual([]);
});

test("a match can be played against a harder computer, and the page remembers it", async ({
  page,
}, info) => {
  const problems = await openStart(page);
  await page.getByRole("button", { name: "Skirmish" }).click();
  const level = page.getByRole("group", { name: "Level" });
  const chosen = level.locator('[aria-pressed="true"]');
  await expect(level.getByRole("button")).toHaveText(["Easier", "Normal", "Harder"]);
  await level.getByRole("button", { name: "Harder" }).click();
  await expect(chosen).toHaveText("Harder");
  await waiting(page);
  await expect(level).toContainText("Earns no more, but plays better");
  const plays = async () => {
    const replay = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "null");
    return replay.scenario.skirmish.sides.map((side: { plays?: string }) => side.plays);
  };
  expect(await plays()).toEqual([undefined, "harder"]);
  await page.reload();
  await waiting(page);
  await page.getByRole("button", { name: "Skirmish" }).click();
  await expect(chosen).toHaveText("Harder");
  await waiting(page);
  expect(await plays()).toEqual([undefined, "harder"]);
  // The whole row stays on one line, and leaves the names of the places alone.
  for (const [width, height] of [
    [1366, 768],
    [911, 512],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    const found = await level.evaluate((row) => {
      const words = document.createRange();
      words.selectNodeContents(row.querySelector(".how-about") ?? row);
      const [box] = words.getClientRects();
      const tags = [...document.querySelectorAll<HTMLElement>(".tag")];
      const near = tags.filter((tag) => {
        const its = tag.getBoundingClientRect();
        const apart =
          its.left >= (box?.right ?? 0) || its.right <= row.getBoundingClientRect().left;
        const level = its.top < (box?.bottom ?? 0) && its.bottom > (box?.top ?? 0);
        return tag.checkVisibility({ visibilityProperty: true }) && level && !apart;
      });
      return { lines: words.getClientRects().length, near: near.map((tag) => tag.textContent) };
    });
    expect(found, `${width}x${height}`).toEqual({ lines: 1, near: [] });
    await page.screenshot({ path: info.outputPath(`harder ${width}x${height}.png`) });
  }
  expect(problems).toEqual([]);
});

test("another battle can be chosen with the arrow keys or the mouse", async ({ page }, info) => {
  const problems = await openStart(page);
  await page.keyboard.press("ArrowDown");
  await expect(chosen(page)).toHaveText("Take the gap");
  await waiting(page);
  await expect(page.locator(".tag", { hasText: "a gun guards it" })).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("take.png") });
  await page.keyboard.press("ArrowDown");
  await expect(chosen(page)).toHaveText("Skirmish");
  await waiting(page);
  await expect(page.locator(".start")).toContainText("7 points to take");
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("skirmish.png") });
  // It can be played from both sides, and the words change with the side.
  const row = (name: string) => page.getByRole("group", { name });
  const as = row("You play").locator('[aria-pressed="true"]');
  const against = row("Against").locator('[aria-pressed="true"]');
  await expect(as).toHaveText("Regulars");
  await expect(against).toHaveText("Swarm");
  await expect(page.locator(".start")).toContainText("tear down the hive");
  await page.keyboard.press("ArrowRight");
  await expect(as).toHaveText("Swarm");
  // Nobody plays against their own side.
  await expect(against).toHaveText("Regulars");
  await waiting(page);
  await expect(chosen(page)).toHaveText("Skirmish");
  await expect(page.locator(".start")).toContainText("tear down the command post");
  await expect(page.locator(".tag:visible", { hasText: "Your hive" })).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("swarm.png") });
  // The third side can meet both others.
  await page.keyboard.press("ArrowRight");
  await expect(as).toHaveText("Guild");
  await waiting(page);
  await expect(page.locator(".start")).toContainText("tear down the command post");
  await expect(page.locator(".tag:visible", { hasText: "Your headquarters" })).toBeVisible();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(as).toHaveText("Guild");
  await expect(against).toHaveText("Swarm");
  await expect(page.locator(".start")).toContainText("tear down the hive");
  await waiting(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("guild.png") });
  // The computer's guild is there for the Regulars only.
  const others = row("Against").getByRole("button");
  await expect(others).toHaveText(["Regulars", "Swarm"]);
  await page.keyboard.press("ArrowLeft");
  await expect(as).toHaveText("Swarm");
  await expect(against).toHaveText("Regulars");
  await expect(others).toHaveText(["Regulars", "Swarm"]);
  await page.keyboard.press("ArrowDown");
  await expect(chosen(page)).toHaveText("Sandbox");
  await waiting(page);
  await expect(page.locator(".start")).toContainText("Nothing to hold");
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("sandbox.png") });
  // The side that was chosen last is still chosen there.
  await page.keyboard.press("ArrowUp");
  await expect(as).toHaveText("Swarm");
  await row("You play").getByRole("button", { name: "Regulars" }).click();
  await expect(against).toHaveText("Swarm");
  await expect(others).toHaveText(["Regulars", "Swarm", "Guild"]);
  await row("Against").getByRole("button", { name: "Guild" }).click();
  await expect(page.locator(".start")).toContainText("tear down the headquarters");
  await waiting(page);
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("against-guild.png") });
  await row("Against").getByRole("button", { name: "Swarm" }).click();
  await expect(page.locator(".start")).toContainText("tear down the hive");
  await page.getByRole("button", { name: "Hold the gap" }).click();
  await expect(chosen(page)).toHaveText("Hold the gap");
  // Quicker than anything can be loaded: only the last choice counts.
  for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowDown");
  await page.getByRole("button", { name: "Begin" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-where", "battle", { timeout: 15_000 });
  await expect(page.locator(".sandbox")).toBeVisible();
  await expect(page.getByLabel("Fog of war")).not.toBeChecked();
  expect(await camera(page)).toMatchObject({ x: 128, z: 160, distance: 74 });
  await expect.poll(async () => (await state(page)).tick).toBeGreaterThan(5);
  expect(problems).toEqual([]);
});

test("a battle in the address begins at once", async ({ page }) => {
  await page.goto("/?scenario=sandbox");
  await page.waitForFunction(() => window.rts !== undefined);
  expect(await where(page)).toBe("battle");
  await expect(page.locator(".start")).toBeHidden();
  await expect.poll(async () => (await state(page)).tick).toBeGreaterThan(5);
});

test("whoever wants less motion gets none before the battle", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openStart(page);
  const first = await camera(page);
  await page.waitForTimeout(1500);
  expect(await camera(page)).toEqual(first);
  await page.keyboard.press("Enter");
  // It would be on its way for 1.8 seconds otherwise.
  await expect(page.locator("body")).toHaveAttribute("data-where", "battle", { timeout: 1000 });
  expect(await camera(page)).toMatchObject({ x: 128, z: 134, distance: 74 });
});

test("the start screen and the menu fit on small and large screens", async ({ page }, info) => {
  const problems = await openStart(page);
  /** Whatever is outside the window, or on top of something else. */
  const wrong = (parts: string) =>
    page.evaluate((parts) => {
      const found: string[] = [];
      const all = [...document.querySelectorAll<HTMLElement>(parts)].filter((part) =>
        part.checkVisibility({ visibilityProperty: true }),
      );
      const boxes = all.map((part) => ({ part, box: part.getBoundingClientRect() }));
      boxes.forEach(({ part, box }, i) => {
        const says = part.textContent;
        if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) {
          found.push(`${says} is outside`);
        }
        for (const { part: other, box: its } of boxes.slice(i + 1)) {
          const apart =
            its.left >= box.right - 1 ||
            its.right <= box.left + 1 ||
            its.top >= box.bottom - 1 ||
            its.bottom <= box.top + 1;
          if (!apart) found.push(`${says} is over ${other.textContent}`);
        }
      });
      return all.length > 2 ? found : ["nothing is there"];
    }, parts);
  // The last ones are 1366x768 with the page at 125% and 150%.
  const sizes = [
    [2560, 1440],
    [1920, 1080],
    [1366, 768],
    [1280, 720],
    [1093, 614],
    [911, 512],
  ] as const;
  const fits = async (what: string, parts: string) => {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => wrong(parts), `${what} ${width}x${height}`).toEqual([]);
      // A picture takes long, and these two show the most.
      if (width !== 2560 && width !== 911) continue;
      await page.screenshot({ path: info.outputPath(`${what} ${width}x${height}.png`) });
    }
  };
  const parts = ".start :is(h1, .name, p, button), .tag";
  await fits("first", parts);
  await page.keyboard.press("ArrowDown");
  await waiting(page);
  await fits("second", parts);
  await page.keyboard.press("ArrowDown");
  await waiting(page);
  await fits("third", parts);
  await page.getByRole("button", { name: "Watch", exact: true }).click();
  await waiting(page);
  await fits("watched", parts);
  await page.keyboard.press("ArrowDown");
  await waiting(page);
  await fits("fourth", parts);
  await page.keyboard.press("Enter");
  await expect(page.locator("body")).toHaveAttribute("data-where", "battle");
  await page.keyboard.press("Escape");
  await fits("menu", ".band :is(h1, p, button)");
  await page.keyboard.press("KeyL");
  await fits("really", ".band :is(h1, p, button)");
  expect(problems).toEqual([]);
});
