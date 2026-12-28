import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { click, placeOf, quarters, step, units } from "./match.ts";

const MATCH = "match-swarm:guild,regulars";

/** The match begins with these on the field as well. */
async function withMore(page: Page, more: { units?: object[]; structures?: object[] }) {
  await page.route("**/scenarios/match-swarm.json*", async (route) => {
    const response = await route.fetch();
    const { units = [], structures = [] } = more;
    const text = `"structures": ${JSON.stringify(structures)}, "units": ${JSON.stringify(units)}`;
    // The file comes as a line of code that holds the text.
    const body = (await response.text()).replace('\\"units\\": []', text.replaceAll('"', '\\"'));
    await route.fulfill({ response, body });
  });
}

/** The mouse rests on the picture of the only unit that is selected. It goes through to the battlefield. */
async function overPortrait(page: Page, name: string) {
  const portrait = await page.getByRole("button", { name: `${name}: go there` }).boundingBox();
  if (!portrait) throw new Error("it is not on the page");
  const [x, y] = [portrait.x + portrait.width / 2, portrait.y + portrait.height * 0.7];
  await page.mouse.move(x, y, { steps: 4 });
}

const buildings = (page: Page) =>
  page.evaluate(() => window.rts?.structures().filter(({ owner }) => owner === 0) ?? []);

test("the guild builds a shift house and trains its people there", async ({ page }, info) => {
  const problems = await openAt(page, MATCH, 1);
  await click(page, 128, 230);
  await expect(quarters(page)).toContainText("Headquarters");
  await expect(quarters(page)).toContainText("Rigger");
  await page.screenshot({ path: info.outputPath("headquarters.png") });

  // Only what the guild builds is offered, and that comes first.
  await page.evaluate((all) => window.rts?.select(all), await units(page, "rigger_team"));
  await page.keyboard.press("b");
  const row = page.getByRole("region", { name: "What to build" });
  const offer = (name: RegExp) => row.getByRole("button", { name });
  await expect(offer(/Shift house/)).toBeVisible();
  await expect(offer(/Conversion yard/)).toBeVisible();
  await expect(offer(/Barracks/)).toBeHidden();
  await page.screenshot({ path: info.outputPath("build.png") });
  await page.keyboard.press("t");
  const at = await placeOf(page, 104, 212);
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  await page.mouse.click(at.x, at.y);
  const ready = async () => (await buildings(page)).filter(({ finished }) => finished).length > 1;
  for (let i = 0; i < 18 && !(await ready()); i++) await step(page, 10);
  expect(await ready()).toBe(true);

  await click(page, 104, 212);
  for (const who of ["Hand", "Driller", "Charge thrower"])
    await expect(quarters(page).getByRole("button", { name: new RegExp(who) })).toBeVisible();
  const before = (await units(page, "hand_squad")).length;
  await page.screenshot({ path: info.outputPath("shift-house.png") });
  await quarters(page).getByRole("button", { name: /Hand/ }).first().click();
  await step(page, 25);
  expect(await units(page, "hand_squad")).toHaveLength(before + 1);
  expect(problems).toEqual([]);
});

test("drillers open a bunker that they were sent to", async ({ page }, info) => {
  await withMore(page, {
    structures: [{ player: 1, kind: "bunker", at_cm: [12800, 15000], towards_cm: [12800, 20000] }],
    units: [
      { player: 0, kind: "driller_team", at_cm: [12800, 16400] },
      { player: 0, kind: "roadheader", at_cm: [13600, 16600] },
    ],
  });
  const problems = await openAt(page, MATCH, 1, { fog: false });
  const bunker = await page.evaluate(
    () => window.rts?.structures().find(({ owner, z }) => owner === 1 && z === 150)?.id ?? -1,
  );
  expect(bunker).toBeGreaterThan(-1);
  const sent = [...(await units(page, "driller_team")), ...(await units(page, "roadheader"))];
  await page.evaluate(
    ([units, structure]) =>
      window.rts?.command(0, {
        raze: { units: units as number[], structure: structure as number },
      }),
    [sent, bunker] as const,
  );
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 154, distance: 40 }));
  await step(page, 6);
  await page.screenshot({ path: info.outputPath("opening.png") });
  await expect
    .poll(
      async () => {
        await step(page, 5);
        return page.evaluate(
          (id) => window.rts?.structures().some((structure) => structure.id === id),
          bunker,
        );
      },
      { timeout: 30_000 },
    )
    .toBe(false);
  expect(problems).toEqual([]);
});

test("hands are told that a hive takes drillers", async ({ page }, info) => {
  await withMore(page, { units: [{ player: 0, kind: "driller_team", at_cm: [12800, 21000] }] });
  const problems = await openAt(page, "match-swarm:guild,swarm", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 32, distance: 90, heading: 0 }));
  const hive = await placeOf(page, 128, 26);
  for (const [kind, name, says, words] of [
    ["hand_squad", "Hand squad", /Useless against.*Hives/, "No effect on its walls"],
    ["driller_team", "Driller team", /Strong against.*Hives/, /^Tear it down/],
  ] as const) {
    const [one = -1] = await units(page, kind);
    await page.evaluate((unit) => window.rts?.select([unit]), one);
    await expect(page.locator("#selection")).toContainText(name);
    await overPortrait(page, name);
    await expect(page.locator("#card")).toContainText(says);
    await page.screenshot({ path: info.outputPath(`${kind}.png`) });
    await page.mouse.move(hive.x + 5, hive.y);
    await page.mouse.move(hive.x, hive.y);
    await expect(page.locator("#sign")).toHaveText(words);
    await page.screenshot({ path: info.outputPath(`${kind}-at-the-hive.png`) });
  }
  expect(problems).toEqual([]);
});

test("the cards of the guild's units say what they are for", async ({ page }, info) => {
  await withMore(page, { units: [{ player: 0, kind: "roadheader", at_cm: [12800, 21000] }] });
  const problems = await openAt(page, MATCH, 1);
  await page.evaluate((all) => window.rts?.select(all), await units(page, "roadheader"));
  await expect(page.locator("#selection")).toContainText("Roadheader");
  await overPortrait(page, "Roadheader");
  await expect(page.locator("#card")).toContainText("fires on the way");
  await page.screenshot({ path: info.outputPath("roadheader.png") });
  expect(problems).toEqual([]);
});
