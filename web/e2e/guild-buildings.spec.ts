import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { step, units } from "./match.ts";

const MATCH = "match-swarm:guild,regulars";

/** Begins with these as well, and without anybody who plays the other side. */
async function openWith(
  page: Page,
  more: { units?: object[]; structures?: object[] },
): Promise<string[]> {
  await page.route("**/scenarios/match-swarm.json*", async (route) => {
    const response = await route.fetch();
    const inCode = (text: string) => text.replaceAll('"', '\\"');
    const { units = [], structures = [] } = more;
    const all = `"structures": ${JSON.stringify(structures)}, "units": ${JSON.stringify(units)}`;
    const body = (await response.text())
      .replace(inCode('"units": []'), inCode(all))
      .replace(inCode(', "computer": true'), "");
    await route.fulfill({ response, body });
  });
  return openAt(page, MATCH, 1);
}

const building = (page: Page, kind: string) =>
  page.evaluate((kind) => window.rts?.buildings().find((one) => one.kind === kind), kind);
const idOf = (page: Page, x: number, z: number) =>
  page.evaluate(
    ([x, z]) => window.rts?.structures().find((one) => one.x === x && one.z === z)?.id ?? -1,
    [x, z] as const,
  );

test("a shift house is bolted together bit by bit", async ({ page }, info) => {
  const problems = await openWith(page, {});
  await page.evaluate(() => window.rts?.camera({ x: 110, z: 214, distance: 40, heading: 0 }));
  await page.evaluate(
    (all) =>
      window.rts?.command(0, {
        build: { units: all, kind: "shift_house", at_cm: [11000, 21200], towards_cm: [11000, 0] },
      }),
    await units(page, "rigger_team"),
  );
  const seen: number[] = [];
  let turned = 0;
  for (let i = 0; i < 90 && (seen.at(-1) ?? 0) < 1; i++) {
    await step(page, 2);
    const now = await building(page, "shift_house");
    const grown = now?.grown ?? 0;
    if (grown < 0.9) turned = now?.turned ?? 0;
    if (seen.length === 0 || grown > (seen.at(-1) ?? 0)) seen.push(grown);
    if (grown > 0.45 && grown < 0.55) await page.screenshot({ path: info.outputPath("half.png") });
  }
  expect(seen.at(-1)).toBe(1);
  expect(seen.length).toBeGreaterThan(10);
  // Nothing runs before it is finished.
  expect(turned).toBeLessThan(1);
  await page.screenshot({ path: info.outputPath("whole.png") });
  expect(problems).toEqual([]);
});

test("the cage fetches whoever is trained, and the crane only works for machines", async ({
  page,
}, info) => {
  const facing = (x: number) => ({ at_cm: [x, 21200], towards_cm: [x, 0], player: 0 });
  const problems = await openWith(page, {
    structures: [
      { kind: "shift_house", ...facing(11000) },
      { kind: "conversion_yard", ...facing(14600) },
    ],
  });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 212, distance: 60, heading: 0 }));
  await step(page, 3);
  const idle = await building(page, "conversion_yard");
  expect(await building(page, "shift_house")).toMatchObject({ grown: 1, lift: 1, worked: 0 });
  expect(idle?.worked).toBe(0);
  // The wheels of the tower always turn.
  expect((await building(page, "headquarters"))?.turned).toBeGreaterThan(1);

  const before = (await units(page, "hand_squad")).length;
  const structure = await idOf(page, 110, 212);
  await page.evaluate(
    (structure) => window.rts?.command(0, { train: { structure, kind: "hand_squad" } }),
    structure,
  );
  await step(page, 3);
  expect((await building(page, "shift_house"))?.lift).toBe(0);
  await page.screenshot({ path: info.outputPath("down.png") });
  for (let i = 0; i < 60 && (await units(page, "hand_squad")).length === before; i++) {
    await step(page, 0.5);
  }
  expect(await units(page, "hand_squad")).toHaveLength(before + 1);
  expect((await building(page, "shift_house"))?.lift).toBe(1);
  await page.screenshot({ path: info.outputPath("up.png") });
  expect((await building(page, "conversion_yard"))?.worked).toBe(0);
  expect(problems).toEqual([]);
});

test("the winding tower falls before the card comes", async ({ page }, info) => {
  test.setTimeout(90_000);
  const tanks = Array.from({ length: 12 }, (_, i) => ({
    ...{ player: 1, kind: "heavy_vehicle" },
    at_cm: [9_600 + 600 * i, 19_700],
  }));
  const problems = await openWith(page, { units: tanks });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 224, distance: 60, heading: 0 }));
  await page.evaluate(async () => {
    const tanks = window.rts?.state().entities.filter((e) => e.kind === "heavy_vehicle") ?? [];
    const units = [...new Set(tanks.map((e) => e.unit ?? -1))];
    await window.rts?.command(1, { fire_at: { units, at_cm: [12_800, 23_000] } });
  });
  const health = () =>
    page.evaluate(() => window.rts?.structures().find((s) => s.x === 128 && s.z === 230)?.health);
  let hurt = 0;
  for (let i = 0; i < 600 && ((await health()) ?? 0) > 12; i++) {
    await step(page, 0.2);
    hurt = Math.max(hurt, (await building(page, "headquarters"))?.fallen ?? 0);
  }
  expect(hurt).toBeGreaterThan(5);
  await page.screenshot({ path: info.outputPath("hurt.png") });
  // Only a battle that goes on waits with the card.
  const { fell, down, card } = await page.evaluate(async () => {
    const at = { fell: 0, down: 0, card: 0 };
    await window.rts?.resume(1);
    while (at.card === 0) {
      const now = await new Promise<number>(requestAnimationFrame);
      const tower = window.rts?.buildings().find(({ kind }) => kind === "headquarters");
      if (tower && tower.ruined > 0) at.fell ||= now;
      if (tower?.ruined === 1) at.down ||= now;
      if (!document.getElementById("outcome")?.hidden) at.card = now;
    }
    return at;
  });
  await page.screenshot({ path: info.outputPath("card.png") });
  await expect(page.getByRole("dialog")).toContainText("Your headquarters");
  expect(card - fell).toBeGreaterThan(4500);
  expect(card - fell).toBeLessThan(9000);
  expect(card - down).toBeGreaterThan(1500);
  expect(problems).toEqual([]);
});
