import { expect, test } from "@playwright/test";
import { open, openAt } from "./battle.ts";

test("the page opens on the battle and says what is coming", async ({ page }) => {
  const problems = await open(page, "");
  const banner = page.locator("#battle");
  await expect(banner).toContainText("Hold the post.");
  await expect(banner).toContainText("First wave in 1:");
  await expect(banner).toContainText("2 rifle squads");
  expect(problems).toEqual([]);
});

test("waves count down, help is announced, and the battle can be won", async ({ page }) => {
  const problems = await openAt(page, "skirmish", 20);
  const programs = await page.evaluate(() => window.rts?.cost().programs);
  const banner = page.locator("#battle");
  await expect(banner).toContainText("First wave in 0:04");
  await expect(banner).toContainText("1 carver pack");
  await page.evaluate(() => window.rts?.step(100));
  await expect(banner).toContainText("Last wave in 0:");
  await page.evaluate(() => window.rts?.step(200));
  await expect(banner).toContainText("No more waves");
  await expect(banner).toContainText("Reinforcements have arrived: 1 engineer squad");

  await page.evaluate(() => window.rts?.step(1200));
  const outcome = page.getByRole("dialog", { name: "You held the post" });
  await expect(outcome).toBeVisible();
  await expect(outcome).toContainText("Enemy losses13 of 13");
  await expect(banner).toBeHidden();
  await page.screenshot({ path: "test-results/battle-won.png" });
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(programs);
  expect(problems).toEqual([]);
});

test("a post left to the enemy is lost, and the battle can be fought again", async ({ page }) => {
  const problems = await openAt(page, "skirmish", 0);
  await page.evaluate(async () => {
    const away = { units: [0, 1], to_cm: [1000, 12000] as [number, number] };
    await window.rts?.command(0, { move: away });
    await window.rts?.step(330);
  });
  await expect(page.locator("#battle")).toContainText("The enemy is taking the post");
  await page.screenshot({ path: "test-results/battle-overrun.png" });
  await page.evaluate(() => window.rts?.step(300));
  const outcome = page.getByRole("dialog", { name: "You lost the post" });
  await expect(outcome).toContainText("The enemy took it.");
  // On a slow computer the old battle is still there for a while, and lost.
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, options) {
      const late = message.type === "load" ? 600 : 0;
      setTimeout(() => post.call(this, message, options as StructuredSerializeOptions), late);
    };
  });
  await outcome.getByRole("button", { name: "Fight again" }).click();
  await expect(outcome).toBeHidden();
  await page.waitForTimeout(1200);
  await expect(outcome).toBeHidden();
  await expect(page.locator("#battle")).toContainText("First wave in 0:0");
  expect(await page.evaluate(() => window.rts?.state().entities.length)).toBe(9);
  expect(problems).toEqual([]);
});
