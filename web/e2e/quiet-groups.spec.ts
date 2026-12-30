import { expect, type Page, test } from "@playwright/test";
import { open, openAt } from "./battle.ts";

const selected = (page: Page) => page.evaluate(() => window.rts?.selected() ?? []);
const select = (page: Page, units: readonly number[]) =>
  page.evaluate((units) => window.rts?.select([...units]), units);
const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const own = (page: Page, kind = "") =>
  page.evaluate((kind) => {
    const all = window.rts?.state().entities ?? [];
    const ours = all.filter((e) => e.owner === 0 && (kind === "" || e.kind === kind));
    return [...new Set(ours.map(({ unit }) => unit ?? -1))];
  }, kind);

const ladder = (page: Page) => page.getByRole("navigation", { name: "Groups" });
const rung = (page: Page, group: number) =>
  ladder(page)
    .locator(".rungs > *")
    .nth(group - 1);
const OPEN = /\bopen\b/;

/** What of the list can be seen, in words: the shade, the scale, and the parts of each line. */
const seen = (page: Page) =>
  ladder(page).evaluate((list) => {
    const clear = (part: Element, pseudo?: string) =>
      Number(getComputedStyle(part, pseudo).opacity) > 0;
    const found = ["::before", "::after"].filter((shade) => clear(list, shade));
    for (const part of list.querySelectorAll(".rung > *")) {
      const line = part.closest(".rung");
      if (!part.checkVisibility() || !line || !clear(part)) continue;
      const which = line.classList.contains("idle") ? "idle" : line.querySelector("b")?.textContent;
      const tag = part.tagName.toLowerCase();
      found.push(`${which} ${tag === "kbd" ? tag : part.className || tag}`);
    }
    return found;
  });

async function save(page: Page, group: number, units: readonly number[]): Promise<void> {
  await select(page, units);
  await page.keyboard.press(`Shift+Digit${group}`);
}

/** The middle of the number of a group. */
async function numberOf(page: Page, group: number): Promise<{ x: number; y: number }> {
  const box = await rung(page, group).locator("b").boundingBox();
  if (!box) throw new Error(`group ${group} is not there`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Groups 2 and 5 of a battle that stands still, at rest. */
async function twoGroups(page: Page): Promise<{ problems: string[]; squads: number[] }> {
  const problems = await openAt(page, "sandbox", 1);
  const squads = await own(page, "engineer_squad");
  await save(page, 2, squads);
  await save(page, 5, await own(page, "heavy_vehicle"));
  await expect(rung(page, 5)).not.toHaveClass(/fresh/);
  await expect.poll(() => seen(page)).toEqual(AT_REST);
  return { problems, squads };
}
/** The engineers have nothing to do. */
const AT_REST = ["2 b", "5 b", "idle kind", "idle kbd"];

test("only the numbers of the groups are left until the mouse rests on them", async ({ page }) => {
  const { problems } = await twoGroups(page);
  const { x, y } = await numberOf(page, 5);
  await page.mouse.move(x, y);
  await expect(ladder(page)).toHaveClass(OPEN);
  await expect
    .poll(() => seen(page))
    .toEqual(expect.arrayContaining(["::before", "::after", "2 kind", "2 size", "5 health"]));
  // The whole list keeps it open, and not only the numbers.
  await page.mouse.move(x + 60, y);
  await page.waitForTimeout(600);
  await expect(ladder(page)).toHaveClass(OPEN);
  await page.mouse.move(800, 450);
  await expect(ladder(page)).not.toHaveClass(OPEN);
  await expect.poll(() => seen(page)).toEqual(AT_REST);

  // At the edge the mouse moves the camera.
  await page.mouse.move(2, y);
  await page.waitForTimeout(500);
  await expect(ladder(page)).not.toHaveClass(OPEN);
  expect(problems).toEqual([]);
});

test("a tap of Ctrl shows the groups for a few seconds, and a second one hides them", async ({
  page,
}) => {
  const { problems } = await twoGroups(page);
  const tap = () => page.keyboard.press("Control");
  await tap();
  await expect(ladder(page)).toHaveClass(OPEN);
  await tap();
  await expect(ladder(page)).not.toHaveClass(OPEN, { timeout: 1000 });
  await tap();
  await expect(ladder(page)).toHaveClass(OPEN);
  await page.waitForTimeout(2500);
  await expect(ladder(page)).toHaveClass(OPEN);
  await expect(ladder(page)).not.toHaveClass(OPEN);

  // With another key, with a click or held it is something else.
  await page.keyboard.press("Control+KeyA");
  await page.keyboard.down("Control");
  await page.waitForTimeout(700);
  await page.keyboard.up("Control");
  await page.keyboard.down("Control");
  await page.mouse.click(800, 300);
  await page.keyboard.up("Control");
  await page.waitForTimeout(200);
  await expect(ladder(page)).not.toHaveClass(OPEN);

  // Nor does the camera stop for it.
  await page.keyboard.down("KeyD");
  await tap();
  await expect(ladder(page)).toHaveClass(OPEN);
  await page.keyboard.up("KeyD");
  expect(problems).toEqual([]);
});

test("the ground behind the numbers can be clicked", async ({ page }) => {
  const { problems, squads } = await twoGroups(page);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 176, distance: 95, heading: 0 }));
  await page.waitForTimeout(500);
  const [unit = -1] = await own(page, "rifle_squad");
  const pings = () => page.evaluate(() => window.rts?.pings() ?? 0);
  const { x, y } = await numberOf(page, 2);
  await select(page, [unit]);
  await page.mouse.click(x, y, { button: "right" });
  expect(await pings(), "an order").toBe(1);
  await page.mouse.click(x, y);
  expect(await selected(page), "not the group").toEqual([]);

  // A box that begins on a number, and one that is drawn across all of them.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(1000, 700, { steps: 5 });
  await expect(page.locator("#box")).toBeVisible();
  await page.mouse.up();
  const boxed = await selected(page);
  expect(boxed.length).toBeGreaterThan(1);
  expect(boxed).not.toEqual(squads);
  await page.mouse.move(400, 650);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 5 });
  await page.waitForTimeout(500);
  await expect(ladder(page)).not.toHaveClass(OPEN);
  await page.mouse.up();
  await page.mouse.move(800, 450);

  // The mark for idle engineers works at once.
  const mark = await page.locator(".rung.idle .kind").boundingBox();
  if (!mark) throw new Error("nobody is idle");
  await page.mouse.click(mark.x + mark.width / 2, mark.y + mark.height / 2);
  const [visited = -1, ...others] = await selected(page);
  expect(others).toEqual([]);
  expect(squads).toContain(visited);
  expect(problems).toEqual([]);
});

test("a group under fire stands out among the numbers", async ({ page }, info) => {
  const { problems, squads } = await twoGroups(page);
  const colour = (group: number) =>
    rung(page, group)
      .locator("b")
      .evaluate((number) => getComputedStyle(number).backgroundColor);
  const nothing = await colour(5);
  expect(await colour(2)).toBe(nothing);
  await page.evaluate(async (unit) => {
    const { x = 0, z = 0 } = window.rts?.state().entities.find((e) => e.unit === unit) ?? {};
    const at_cm: [number, number] = [Math.round(x * 100) + 500, Math.round(z * 100)];
    await window.rts?.command(1, { spawn: { kind: "carver_pack", at_cm } });
  }, squads[0] ?? -1);
  await expect
    .poll(async () => {
      await step(page, 5);
      return rung(page, 2).getAttribute("class");
    })
    .toMatch(/\bhit\b/);
  await page.waitForTimeout(500);
  expect(await colour(2)).not.toBe(nothing);
  expect(await colour(5)).toBe(nothing);
  expect(await seen(page)).toEqual(expect.arrayContaining(["2 b", "5 b"]));
  expect(await seen(page)).not.toContain("2 kind");
  await page.screenshot({ path: info.outputPath("under-fire.png") });
  await page.keyboard.press("Control");
  await expect.poll(() => seen(page)).toEqual(expect.arrayContaining(["2 kind", "2 burst"]));
  expect(problems).toEqual([]);
});

test("a new battle begins with nobody under fire", async ({ page }) => {
  const { problems, squads } = await twoGroups(page);
  // Late in one battle is far ahead of the beginning of the next.
  await step(page, 600);
  await page.evaluate(async (unit) => {
    const { x = 0, z = 0 } = window.rts?.state().entities.find((e) => e.unit === unit) ?? {};
    const at_cm: [number, number] = [Math.round(x * 100) + 500, Math.round(z * 100)];
    await window.rts?.command(1, { spawn: { kind: "carver_pack", at_cm } });
  }, squads[0] ?? -1);
  const hurt = () =>
    page.evaluate(
      (squads) =>
        window.rts
          ?.state()
          .entities.some((e) => squads.includes(e.unit ?? -1) && (e.health ?? 100) < 100),
      squads,
    );
  await expect
    .poll(async () => {
      await step(page, 5);
      return hurt();
    })
    .toBe(true);
  await expect(rung(page, 2)).toHaveClass(/\bhit\b/);

  await page.evaluate(async () => {
    await window.rts?.load("sandbox");
    await window.rts?.step(1);
    await window.rts?.rendered();
  });
  await save(page, 2, await own(page, "engineer_squad"));
  await step(page, 20);
  await expect(rung(page, 2).locator(".size")).toHaveText(/\d/);
  await expect(rung(page, 2)).not.toHaveClass(/\bhit\b/);
  // Whoever is under fire does not count as idle.
  await expect.poll(() => seen(page)).toEqual(["2 b", "idle kind", "idle kbd"]);
  expect(problems).toEqual([]);
});

test("a group that is saved shows for a moment", async ({ page }) => {
  const problems = await openAt(page, "sandbox", 1);
  await expect.poll(() => seen(page)).toEqual(["idle kind", "idle kbd"]);
  await save(page, 4, await own(page, "heavy_vehicle"));
  await expect
    .poll(() => seen(page))
    .toEqual(expect.arrayContaining(["4 kind", "4 size", "4 health"]));
  await expect(ladder(page)).not.toHaveClass(OPEN);
  await expect.poll(() => seen(page)).toEqual(["4 b", "idle kind", "idle kbd"]);
  expect(problems).toEqual([]);
});

test("without motion the groups come and go at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await twoGroups(page);
  const moving = () =>
    page.evaluate(() =>
      document.getAnimations().filter(({ playState }) => playState === "running"),
    );
  await page.keyboard.press("Control");
  await expect(ladder(page)).toHaveClass(OPEN);
  expect(await seen(page)).toContain("2 kind");
  expect(await moving()).toEqual([]);
  await page.keyboard.press("Control");
  await expect(ladder(page)).not.toHaveClass(OPEN);
  expect(await seen(page)).toEqual(AT_REST);
  expect(await moving()).toEqual([]);
});

test("whoever walks to a group with Tab sees it", async ({ page }) => {
  await twoGroups(page);
  await select(page, []);
  await rung(page, 2).focus();
  await page.keyboard.press("Tab");
  await expect(rung(page, 5)).toBeFocused();
  await expect(ladder(page)).toHaveClass(OPEN);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(ladder(page)).not.toHaveClass(OPEN);
});

test("the browser asks before Ctrl and another key end a battle", async ({ page }) => {
  await openAt(page, "skirmish", 0);
  let asked = 0;
  page.on("dialog", async (dialog) => {
    expect(dialog.type()).toBe("beforeunload");
    asked++;
    await dialog.dismiss();
  });
  /** What Ctrl and R would do. The browser itself is not there to be asked. */
  const leave = () =>
    page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true })));
  // It only asks for somebody who has done something here.
  await page.mouse.click(800, 450);
  expect(await leave(), "without Ctrl").toBe(true);
  await page.keyboard.down("Control");
  expect(await leave(), "with Ctrl").toBe(false);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toBe(1);
  await page.keyboard.up("Control");
  expect(await leave(), "after Ctrl").toBe(true);

  // A battle that is lost is over.
  await page.evaluate(async () => {
    const away = { units: [0, 1], to_cm: [1000, 12000] as [number, number] };
    await window.rts?.command(0, { move: away });
    await window.rts?.step(630);
  });
  await expect(page.getByRole("dialog", { name: "You lost the post" })).toBeVisible();
  await page.keyboard.down("Control");
  expect(await leave(), "after the battle").toBe(true);
  await page.keyboard.up("Control");
});

test("the battle stands still while the browser asks", async ({ page }) => {
  const problems = await open(page, "sandbox");
  const tick = () => page.evaluate(() => window.rts?.state().tick ?? -1);
  const sign = page.locator(".paused");
  // Nothing on the page can be asked while the question is there.
  await page.evaluate(() => {
    addEventListener("beforeunload", () => {
      document.body.dataset.askedAt = String(window.rts?.state().tick);
    });
  });
  let answered = 0;
  page.on("dialog", async (dialog) => {
    await new Promise((done) => setTimeout(done, 2000));
    await dialog.dismiss();
    answered++;
  });
  const ask = async () => {
    const before = answered;
    await page.keyboard.down("Control");
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => answered).toBe(before + 1);
    await page.keyboard.up("Control");
  };
  await page.mouse.click(800, 450);
  await page.keyboard.press("=");
  await expect(page.locator(".corner .pace .speed")).toHaveText("2×");
  await expect.poll(tick).toBeGreaterThan(5);

  await ask();
  await expect(sign).toBeVisible();
  await page.waitForTimeout(300);
  const at = await tick();
  const askedAt = await page.evaluate(() => Number(document.body.dataset.askedAt));
  // In two seconds it would have been 80.
  expect(at - askedAt).toBeLessThan(10);
  await page.waitForTimeout(500);
  expect(await tick()).toBe(at);

  // One that stood still before does not go on because of the question.
  await ask();
  await expect(sign).toBeVisible();
  expect(await tick()).toBe(at);
  await page.keyboard.press("Space");
  await expect(sign).toBeHidden();
  await expect.poll(tick).toBeGreaterThan(at);
  await expect(page.locator(".corner .pace .speed")).toHaveText("2×");

  // Without Ctrl there is no question, and nothing waits for an answer.
  await page.evaluate(() => dispatchEvent(new Event("beforeunload", { cancelable: true })));
  await page.waitForTimeout(300);
  await expect(sign).toBeHidden();
  expect(problems).toEqual([]);
});
