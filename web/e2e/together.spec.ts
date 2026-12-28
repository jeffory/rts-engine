import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { purse, step, units } from "./match.ts";

const lesson = (page: Page) => purse(page).locator(".lesson");
const line = (page: Page) => page.locator("#alerts button").filter({ hasText: "Swarm" });
const select = (page: Page, all: number[]) => page.evaluate((all) => window.rts?.select(all), all);

/** The swarm of the player has been in fights for so long, and meets a squad at once. */
async function openAfter(page: Page, fought_s: number): Promise<string[]> {
  await page.route("**/scenarios/match-regulars.json*", async (route) => {
    const response = await route.fetch();
    // The file comes as a line of code that holds the text.
    const inCode = (text: string) => text.replaceAll('"', '\\"');
    const squad = { player: 1, kind: "rifle_squad", at_cm: [12_800, 18_000] };
    const changes = [
      ['"side": "swarm"', `"side": "swarm", "fought_s": ${fought_s}`],
      ['"units": []', `"units": [${JSON.stringify(squad)}]`],
    ];
    let body = await response.text();
    for (const [from = "", to = ""] of changes) {
      body = body.replace(inCode(from), inCode(to)).replace(from, to);
    }
    await route.fulfill({ response, body });
  });
  return openAt(page, "match-regulars", 1);
}

/** How long the swarm has to be in fights for its first level. */
const { swarm } = JSON.parse(readFileSync("../data/sides.json", "utf8"));
const FIRST_S: number = swarm.learns_together.levels[0].after_s;

test("the swarm learns together, and says so once", async ({ page }, info) => {
  const problems = await openAfter(page, 0);
  await expect(lesson(page)).toHaveText("0%");
  await expect(lesson(page)).toHaveAttribute("title", /0% of the way to toughened/);
  await page.unrouteAll();
  await openAfter(page, FIRST_S - 2);
  const [pack = -1] = await units(page, "carver_pack");
  await select(page, [pack]);
  await expect(page.locator("#selection")).not.toContainText("Toughened");
  await expect(async () => {
    await step(page, 1);
    await expect(line(page)).toHaveCount(1, { timeout: 1000 });
  }).toPass();
  await expect(line(page)).toContainText("Swarm toughened now");
  await expect(line(page)).toContainText(/Shrugs off \d+% of hits/);
  await expect(lesson(page)).toHaveAttribute("title", /^Toughened: shrugs off \d+% of hits/);
  await expect(lesson(page).locator(".stripes i:not(.next)")).toHaveCount(1);
  // Everybody has it, also those who have not fought yet, and nothing more is said.
  await expect(page.locator("#selection")).toContainText("Toughened");
  await expect(page.locator(".level-word")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("toughened.png") });
  await step(page, 3);
  await expect(line(page)).toHaveCount(1);
  expect(problems).toEqual([]);
});

test("a swarm that has learned everything shows it, and its card says how", async ({
  page,
}, info) => {
  const problems = await openAfter(page, 60_000);
  await expect(lesson(page)).toHaveText("Hardened");
  await expect(line(page)).toHaveCount(0);
  const hive = await page.evaluate(() => window.rts?.onPage(128, 230));
  await page.mouse.click(hive?.x ?? 0, hive?.y ?? 0);
  await page.getByRole("button", { name: /carver/i }).hover();
  await expect(page.getByRole("tooltip")).toContainText("The whole swarm learns");
  await page.screenshot({ path: info.outputPath("card.png") });
  expect(problems).toEqual([]);
});
