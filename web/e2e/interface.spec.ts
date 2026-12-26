import { readFile } from "node:fs/promises";
import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const selected = (page: Page) => page.evaluate(() => window.rts?.selected() ?? []);
const select = (page: Page, units: readonly number[]) =>
  page.evaluate((units) => window.rts?.select([...units]), units);
const camera = (page: Page) => page.evaluate(() => window.rts?.camera({}) ?? { x: 0, z: 0 });
const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
/** Long enough for what is shown about units to be brought up to date. */
const refreshed = (page: Page) => page.waitForTimeout(300);

/** Own units of a kind, or of all kinds. */
const own = (page: Page, kind = "") =>
  page.evaluate((kind) => {
    const all = window.rts?.state().entities ?? [];
    const ours = all.filter((e) => e.owner === 0 && (kind === "" || e.kind === kind));
    return [...new Set(ours.map(({ unit }) => unit ?? -1))];
  }, kind);

/** The middle of some units on the map. */
const middle = (page: Page, units: readonly number[]) =>
  page.evaluate((units) => {
    const all = window.rts?.state().entities.filter((e) => units.includes(e.unit ?? -1)) ?? [];
    const mean = (of: (e: (typeof all)[number]) => number) =>
      all.reduce((sum, e) => sum + of(e), 0) / all.length;
    return { x: mean((e) => e.x ?? 0), z: mean((e) => e.z ?? 0) };
  }, units);

async function expectCameraAt(page: Page, units: readonly number[]): Promise<void> {
  const at = await middle(page, units);
  const away = async () => {
    const { x, z } = await camera(page);
    return Math.hypot(x - at.x, z - at.z);
  };
  await expect.poll(away).toBeLessThan(2);
}

/** Sets creatures on a unit, and waits until somebody in it is wounded. */
async function wound(page: Page, unit: number): Promise<void> {
  const { x, z } = await middle(page, [unit]);
  const at_cm: [number, number] = [Math.round(x * 100) + 500, Math.round(z * 100)];
  await page.evaluate(
    (at_cm) => window.rts?.command(1, { spawn: { kind: "carver_pack", at_cm } }),
    at_cm,
  );
  const hurt = () =>
    page.evaluate(async (unit) => {
      await window.rts?.step(5);
      const all = window.rts?.state().entities.filter((e) => e.unit === unit) ?? [];
      return all.some((e) => e.health < 100);
    }, unit);
  await expect.poll(hurt, { intervals: [10] }).toBe(true);
}

/** Rests the mouse on the numbers of the groups, until everything about them shows. */
async function showGroups(page: Page): Promise<void> {
  const ladder = page.getByRole("navigation", { name: "Groups" });
  const box = await ladder.locator(".rung:visible b").first().boundingBox();
  if (!box) throw new Error("there are no groups");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(ladder).toHaveClass(/\bopen\b/);
}

const cards = (page: Page) => page.locator("#selection .line button");

test("each selected unit has a portrait, with the health of every soldier", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  const [squad = -1, other = -1] = await own(page, "engineer_squad");
  const [tank = -1] = await own(page, "heavy_vehicle");
  await wound(page, squad);
  const health = await page.evaluate((unit) => {
    const all = window.rts?.state().entities.filter((e) => e.unit === unit) ?? [];
    return all.map((e) => e.health).sort((a, b) => b - a);
  }, squad);
  expect(health.length).toBeGreaterThan(0);
  expect(Math.min(...health, health.length < 4 ? 0 : 100)).toBeLessThan(100);

  await select(page, [squad, other, tank]);
  await expect(cards(page)).toHaveCount(3);
  await expect(page.locator("#selection .line .name")).toHaveText(["Engineer", "Engineer", "Tank"]);
  const shown = (element: Element) =>
    [...element.querySelectorAll<HTMLElement>(".scale i")].map((part) =>
      Number.parseInt(part.style.getPropertyValue("--h"), 10),
    );
  const dead = Array.from({ length: 4 - health.length }, () => 0);
  const hurt = cards(page)
    .filter({ has: page.locator(".engineer") })
    .first();
  await expect.poll(() => hurt.evaluate(shown)).toEqual([...health, ...dead]);
  await expect(hurt.locator(".scale .dead")).toHaveCount(dead.length);
  expect(await cards(page).last().evaluate(shown)).toEqual([100]);

  // Alone it is larger, and says it in words.
  await select(page, [squad]);
  await expect(page.locator("#selection h2")).toHaveText("Engineer squad");
  await expect(page.locator("#selection .count")).toContainText(`${health.length} of 4 soldiers`);
  expect(await page.locator("#selection .single").evaluate(shown)).toEqual([...health, ...dead]);
  expect(problems).toEqual([]);
});

test("a portrait can be clicked, left out with Shift, and gone to", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  const squads = (await own(page, "rifle_squad")).slice(0, 3);
  const [first = -1, second = -1, third = -1] = squads;
  await select(page, squads);
  await expect(cards(page)).toHaveCount(3);

  await cards(page)
    .nth(1)
    .click({ modifiers: ["Shift"] });
  expect(await selected(page)).toEqual([first, third]);
  await expect(cards(page)).toHaveCount(2);
  await cards(page).nth(1).click();
  expect(await selected(page)).toEqual([third]);
  await expect(page.locator("#selection .single")).toBeVisible();

  // The first click of the two already leaves only one unit selected.
  await select(page, squads);
  await expect(cards(page)).toHaveCount(3);
  await page.evaluate(() => window.rts?.camera({ x: 30, z: 40 }));
  await cards(page).nth(1).dblclick();
  expect(await selected(page)).toEqual([second]);
  await expectCameraAt(page, [second]);
  expect(problems).toEqual([]);
});

test("many units are put together by kind, and a click takes all of one", async ({ page }) => {
  const problems = await openAt(page, "big-battle", 1);
  const all = await own(page);
  const machineGuns = await own(page, "machine_gun_squad");
  expect(all.length).toBeGreaterThan(20);
  await select(page, all);
  const card = cards(page).filter({ hasText: "Machine gun" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(`×${machineGuns.length}`);
  const counts = await page.locator("#selection .above b").allTextContents();
  const sum = counts.reduce((total, text) => total + Number(text.slice(1)), 0);
  expect(sum).toBe(all.length);

  await card.click({ modifiers: ["Shift"] });
  await expect(card).toHaveCount(0);
  expect((await selected(page)).length).toBe(all.length - machineGuns.length);
  await select(page, all);
  await card.click();
  expect(await selected(page)).toEqual(machineGuns);
  // Few enough now for one portrait each.
  await expect(cards(page)).toHaveCount(machineGuns.length);
  expect(problems).toEqual([]);
});

test("a unit says what it is doing and suffering", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  const [unit = -1, other = -1] = await own(page, "engineer_squad");
  const doing = page.locator("#selection .doing");
  await select(page, [unit]);
  await expect(doing).toHaveText("Waiting for orders");
  await expect(page.locator('#selection [data-plight="idle"]')).toBeVisible();

  const { x, z } = await middle(page, [unit]);
  const [left, down] = [Math.round(x * 100), Math.round(z * 100)];
  const line_cm: [number, number][] = [
    [left - 300, down + 300],
    [left + 300, down + 300],
  ];
  await page.evaluate(
    ([unit, line_cm]) => window.rts?.command(0, { dig: { units: [unit], line_cm, queue: false } }),
    [unit, line_cm] as const,
  );
  await step(page, 120);
  await expect(doing).toHaveText(/^Digging a trench, \d+%$/);
  await expect(page.locator('#selection [data-plight="dig"]')).toBeVisible();
  await page.keyboard.press("KeyX");
  await step(page, 60);
  await expect(doing).toHaveText("Waiting for orders");
  if (other >= 0) await select(page, [unit, other]);
  expect(problems).toEqual([]);

  await openAt(page, "frontal-assault", 440);
  const pinned = await page.evaluate(
    () => window.rts?.state().entities.find((e) => e.pinned)?.unit ?? -1,
  );
  expect(pinned).toBeGreaterThanOrEqual(0);
  await select(page, [pinned]);
  await expect(doing).toHaveText(/^Pinned down/);
  await expect(page.locator('#selection [data-plight="pinned"]')).toBeVisible();
});

test("saved groups are on the scale at the left", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  const ladder = page.getByRole("navigation", { name: "Groups" });
  const rung = (group: number) => ladder.locator(".rungs > *").nth(group - 1);
  await expect(ladder.locator(".rungs")).toBeHidden();
  const squads = await own(page, "engineer_squad");
  const tanks = await own(page, "heavy_vehicle");
  await select(page, squads);
  await page.keyboard.press("Shift+Digit2");
  await select(page, tanks);
  await page.keyboard.press("Shift+Digit5");
  await expect(rung(2)).toContainText(`×${squads.length}`);
  await expect(rung(5)).toContainText(`×${tanks.length}`);
  await expect(rung(5)).toHaveAttribute("aria-pressed", "true");
  await expect(rung(2)).toHaveAttribute("aria-pressed", "false");
  await expect(rung(3)).toBeHidden();

  await page.evaluate(() => window.rts?.camera({ x: 30, z: 40 }));
  await showGroups(page);
  await rung(2).click();
  expect(await selected(page)).toEqual(squads);
  await refreshed(page);
  await expect(rung(2)).toHaveAttribute("aria-pressed", "true");
  // One click does not move the camera.
  const { x, z } = await camera(page);
  expect(Math.hypot(x - 30, z - 40)).toBeLessThan(1);
  await page.waitForTimeout(500);
  await rung(5).dblclick();
  expect(await selected(page)).toEqual(tanks);
  await expectCameraAt(page, tanks);

  // Its health goes down, and it stands out while it is being shot at.
  await expect(rung(2)).not.toHaveClass(/hit/);
  await wound(page, squads[0] ?? -1);
  await expect(rung(2)).toHaveClass(/hit/);
  const health = () =>
    rung(2)
      .locator(".health i")
      .evaluate((bar: HTMLElement) => Number.parseInt(bar.style.getPropertyValue("--h"), 10));
  await expect.poll(health).toBeLessThan(100);
  expect(problems).toEqual([]);
});

test("engineers with nothing to do are counted, and visited one after the other", async ({
  page,
}) => {
  const problems = await openAt(page, "hold-the-gap", 1);
  const engineers = await own(page, "engineer_squad");
  const [first = -1, second = -1] = engineers;
  expect(engineers).toHaveLength(2);
  const mark = page.locator(".rung.idle");
  await expect(mark).toHaveText("2idle.");
  await page.evaluate(() => window.rts?.camera({ x: 30, z: 40 }));
  await page.keyboard.press("Period");
  expect(await selected(page)).toEqual([first]);
  await expectCameraAt(page, [first]);
  await page.keyboard.press("Period");
  expect(await selected(page)).toEqual([second]);
  await showGroups(page);
  await mark.click();
  expect(await selected(page)).toEqual([first]);

  await page.evaluate(
    (unit) => window.rts?.command(0, { move: { units: [unit], to_cm: [12_800, 20_000] } }),
    first,
  );
  await step(page, 5);
  await expect(mark).toHaveText("1idle.");
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Period");
    expect(await selected(page)).toEqual([second]);
  }
  await page.evaluate(
    (unit) => window.rts?.command(0, { move: { units: [unit], to_cm: [12_000, 20_000] } }),
    second,
  );
  await step(page, 5);
  await expect(mark).toBeHidden();
  await page.keyboard.press("Period");
  expect(await selected(page)).toEqual([second]);
  expect(problems).toEqual([]);
});

test("orders can be clicked, and the keyboard stays with the battle", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 176, distance: 95, heading: 0 }));
  await page.waitForTimeout(500);
  const [unit = -1] = await own(page, "rifle_squad");
  await select(page, [unit]);
  const order = (name: string) => page.getByRole("button", { name });
  const target = async () => {
    const [route] = await page.evaluate(
      async (unit) => (await window.rts?.routes([unit])) ?? [],
      unit,
    );
    return route?.points.at(-1);
  };
  for (const name of ["Move", "Attack-move"]) {
    const button = order(name === "Move" ? "Move" : name).first();
    await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    const to = await page.evaluate(() => window.rts?.groundAt(800, 220));
    await page.mouse.click(800, 220);
    await expect(button).toHaveAttribute("aria-pressed", "false");
    await step(page, 2);
    const [x = 0, z = 0] = (await target()) ?? [];
    expect(Math.hypot(x - (to?.x ?? 0), z - (to?.z ?? 0)), name).toBeLessThan(4);
    await order("Stop").click();
    await step(page, 2);
    expect(await target(), name).toBeUndefined();
    expect(await selected(page)).toEqual([unit]);
  }

  // Enter would press the button once more if it had the keyboard.
  await order("Attack-move").click();
  await page.keyboard.press("Enter");
  await expect(order("Attack-move")).toHaveAttribute("aria-pressed", "true");
  await order("Attack-move").click();
  await expect(order("Attack-move")).toHaveAttribute("aria-pressed", "false");
  const before = await camera(page);
  await page.keyboard.down("KeyD");
  await page.waitForTimeout(300);
  await page.keyboard.up("KeyD");
  expect((await camera(page)).x).toBeGreaterThan(before.x + 1);
  expect(problems).toEqual([]);
});

test("the field is reached between the marks, and never through a button", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 176, distance: 95, heading: 0 }));
  await page.waitForTimeout(500);
  const [unit = -1] = await own(page, "rifle_squad");
  await select(page, [unit]);
  // It appears with the next frame, and measuring does not wait for that.
  await expect(page.locator("#selection .facts")).toBeVisible();
  const facts = await page.locator("#selection .facts").boundingBox();
  const stop = await page.getByRole("button", { name: "Stop" }).boundingBox();
  if (!facts || !stop) throw new Error("nothing is shown");
  const pings = () => page.evaluate(() => window.rts?.pings() ?? 0);
  // Neither an order nor a new selection.
  await page.mouse.click(stop.x + 20, stop.y + 20, { button: "right" });
  expect(await pings()).toBe(0);
  await page.mouse.click(stop.x + 20, stop.y + 20);
  expect(await selected(page)).toEqual([unit]);
  // The words are only marks on the glass.
  await page.mouse.click(facts.x + 20, facts.y + 20, { button: "right" });
  expect(await pings()).toBe(1);

  // A box that is being drawn goes on across the buttons.
  await page.mouse.move(100, 120);
  await page.mouse.down();
  await page.mouse.move(stop.x + 20, stop.y + 20, { steps: 5 });
  await expect(page.locator("#box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("#box")).toBeHidden();
  expect((await selected(page)).length).toBeGreaterThan(1);
  expect(problems).toEqual([]);
});

test("nothing covers anything else, on small and large screens", async ({ page }) => {
  await openAt(page, "hold-the-gap", 1);
  const all = await own(page);
  await select(page, all);
  for (const group of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await page.keyboard.press(`Shift+Digit${group}`);
  // The battle is paused already.
  await page.keyboard.press("=");
  // Not on the screen of a player.
  await page.addStyleTag({ content: "#dev { display: none }" });
  await expectApart(page, all);
});

test("nothing covers what the sandbox has to offer", async ({ page }, info) => {
  await openAt(page, "sandbox", 1);
  const all = await own(page);
  await select(page, all);
  for (const group of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await page.keyboard.press(`Shift+Digit${group}`);
  await page.keyboard.press("=");
  await page.addStyleTag({ content: "#dev { display: none }" });
  // Far from here one squad is lost, and another arrives and is shot at: that is as many
  // alerts as there can be.
  await page.evaluate(async () => {
    window.rts?.camera({ x: 128, z: 150, distance: 60, heading: 0 });
    await window.rts?.rendered();
    for (const [x, z, ticks] of [
      [1200, 22500, 480],
      [22500, 22000, 80],
    ] as const) {
      await window.rts?.command(0, { spawn: { kind: "rifle_squad", at_cm: [x, z] } });
      for (const beside of [0, 1000]) {
        const at_cm: [number, number] = [x + beside, z - 4000];
        await window.rts?.command(1, { spawn: { kind: "machine_gun_squad", at_cm } });
      }
      for (let i = 0; i < ticks; i += 40) {
        await window.rts?.step(40);
        await window.rts?.rendered();
      }
    }
  });
  await expect(page.locator("#alerts button")).toHaveCount(3);
  await page.screenshot({ path: info.outputPath("alerts.png") });
  await expectApart(page, await own(page));
  // All of it can be clicked, at any size.
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.selectOption("select[name=drop]", "mortar");
    await page.getByLabel("Fog of war").click({ trial: true, timeout: 2000 });
    await page.locator("select[name=drop]").click({ trial: true, timeout: 2000 });
  }
});

/** The last ones are 1366x768 with the page at 125% and 150%. */
const SIZES = [
  [2560, 1440],
  [1920, 1080],
  [1366, 768],
  [1280, 720],
  [1093, 614],
  [911, 512],
] as const;

/** Whether everything has a place of its own, with all of some units selected and with one. */
async function expectApart(page: Page, all: number[]): Promise<void> {
  const wrong = () =>
    page.evaluate(() => {
      const found: string[] = [];
      const parts = document.querySelectorAll<HTMLElement>(
        "#sight button, #minimap, #built, .post, .facts, .paused, .time .soon p, .time .until b, .sandbox label",
      );
      const shown = [...parts].filter((part) => part.checkVisibility());
      const boxes = shown.map((part) => ({ part, box: part.getBoundingClientRect() }));
      const called = (part: HTMLElement) => part.id || part.textContent || part.className;
      boxes.forEach(({ part, box }, i) => {
        if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) {
          found.push(`${called(part)} is outside`);
        }
        for (const other of boxes.slice(i + 1)) {
          const across = Math.min(box.right, other.box.right) - Math.max(box.left, other.box.left);
          const down = Math.min(box.bottom, other.box.bottom) - Math.max(box.top, other.box.top);
          if (part.contains(other.part) || other.part.contains(part)) continue;
          if (across > 1 && down > 1) found.push(`${called(part)} is over ${called(other.part)}`);
        }
        const size = Number.parseFloat(getComputedStyle(part).fontSize);
        if (size < 12) found.push(`${called(part)} is small`);
      });
      return found;
    });
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    for (const units of [all, all.slice(0, 1)]) {
      await select(page, units);
      await expect.poll(wrong, `${width}x${height}`).toEqual([]);
    }
    await showGroups(page);
    await expect.poll(wrong, `${width}x${height} with the groups in full`).toEqual([]);
    await page.mouse.move(width / 2, height / 2);
  }
}

test("no portrait reaches into the words beside it", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  const kinds = Object.keys(
    JSON.parse(await readFile(new URL("../../data/units.json", import.meta.url), "utf8")),
  );
  await page.evaluate(async (kinds) => {
    for (const [i, kind] of [...kinds, ...kinds].entries()) {
      const at_cm: [number, number] = [6_000 + 800 * i, 20_000];
      await window.rts?.command(0, { spawn: { kind, at_cm } });
    }
    await window.rts?.step(1);
  }, kinds);
  /** How far the pictures reach past the left edge of the words, in pixels. */
  const reach = (pictures: string, words: string) =>
    page.evaluate(
      ([pictures, words]) => {
        const shown = (name: string) =>
          [...document.querySelectorAll(name)].filter((part) => part.checkVisibility());
        // In a row they are cut off where their place ends.
        const ends = shown(pictures).map((picture) =>
          Math.min(
            picture.getBoundingClientRect().right,
            picture.closest(".body")?.getBoundingClientRect().right ?? innerWidth,
          ),
        );
        const starts = shown(words).map((part) => part.getBoundingClientRect().left);
        return Math.max(...ends) - Math.min(...starts);
      },
      [pictures, words] as const,
    );
  const found: string[] = [];
  for (const [width, height] of [
    [1600, 900],
    [911, 512],
  ] as const) {
    await page.setViewportSize({ width, height });
    for (const kind of kinds) {
      const units = (await own(page, kind)).slice(-2);
      expect(units, kind).toHaveLength(2);
      for (const some of [units, units.slice(1)]) {
        await select(page, some);
        await refreshed(page);
        const alone = some.length === 1;
        const over = await (alone
          ? reach(".stand .bust", ".facts")
          : reach(".line .bust", ".order .icon, .order .name"));
        expect(over, "something is there to be measured").toBeGreaterThan(-300);
        if (over > 0) found.push(`${kind}, ${some.length} of them, at ${width}: ${over} px`);
      }
    }
  }
  expect(found).toEqual([]);
});

for (const units of [[], [0]]) {
  test(`all settings and keys can be reached at any size, with ${units.length} selected`, async ({
    page,
  }, info) => {
    const problems = await openAt(page, "sandbox", 1);
    const settings = page.getByRole("region", { name: "Settings" });
    const rows = settings.locator(".row");
    await select(page, units);
    await page.keyboard.press("KeyK");
    await expect(settings).toBeVisible();
    for (const key of ["W", "Shift 1–9", "Full stop", "Delete", "Esc"]) {
      await expect(settings.getByText(key, { exact: true }).first()).toBeAttached();
    }
    // The last one is lower than any that we support, as if there were many more keys.
    for (const [width, height] of [
      [2560, 1440],
      [1920, 1080],
      [1366, 768],
      [1280, 720],
      [1093, 614],
      [911, 512],
      [911, 420],
    ] as const) {
      await page.setViewportSize({ width, height });
      const size = `${width}x${height}, ${units.length} selected`;
      // A picture takes long, and these show the most.
      if ([2560, 1366, 911].includes(width)) {
        await page.screenshot({ path: info.outputPath(`${size}.png`) });
      }
      // What is always there is on the screen, and not below anything.
      for (const part of [
        settings.getByRole("button", { name: "Back to the battle" }),
        settings.getByRole("slider", { name: "Volume" }),
        settings.getByRole("button", { name: "4×" }),
        settings.getByRole("button", { name: "Original keys" }),
      ]) {
        const box = await part.boundingBox();
        expect(box?.x, size).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 9999), size).toBeLessThanOrEqual(width);
        expect((box?.y ?? 0) + (box?.height ?? 9999), size).toBeLessThanOrEqual(height);
      }
      // The rest can be scrolled to, and nothing in it runs into its neighbour.
      for (const row of [rows.first(), rows.last(), settings.getByText("Over unfinished work")]) {
        await row.scrollIntoViewIfNeeded();
        await expect(row, size).toBeInViewport({ ratio: 0.99 });
      }
      const wide = await settings.evaluate((page) =>
        [...page.querySelectorAll<HTMLElement>("dt, dd, h2, button")]
          .filter((part) => part.scrollWidth > part.clientWidth + 1)
          .map((part) => part.textContent),
      );
      expect(wide, size).toEqual([]);
      const font = await rows
        .first()
        .evaluate((row) => Number.parseFloat(getComputedStyle(row).fontSize));
      expect(font, size).toBeGreaterThanOrEqual(12);
    }
    // The question about a key is all there, also at the last keys of the list.
    for (const name of ["Give work up", "Attack-move", "One kind of those selected"]) {
      const key = settings.getByRole("button", { name: `${name}: ` });
      await key.click();
      const ask = settings.locator(".ask");
      await expect(ask, name).toBeInViewport({ ratio: 0.99 });
      const clipped = await ask.evaluate((ask) => {
        const [box, room] = [ask.getBoundingClientRect(), ask.closest(".keys")];
        const around = room?.getBoundingClientRect() ?? box;
        return box.left < around.left || box.right > around.right || box.top < around.top - 1;
      });
      expect(clipped, name).toBe(false);
      await page.screenshot({ path: info.outputPath(`ask ${name}, ${units.length}.png`) });
      await page.keyboard.press("Escape");
      await expect(ask).toBeHidden();
    }
    // Scrolling the list does not zoom.
    const before = await page.evaluate(() => window.rts?.camera({}).distance);
    await rows.first().hover();
    await page.mouse.wheel(0, 60);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => window.rts?.camera({}).distance)).toBe(before);
    await page.keyboard.press("Escape");
    await expect(settings).toBeHidden();
    expect(await selected(page), "Escape was for the page").toEqual(units);
    expect(problems).toEqual([]);
  });
}
