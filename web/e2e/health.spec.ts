import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const select = (page: Page, units: readonly number[]) =>
  page.evaluate((units) => window.rts?.select([...units]), units);
/** The numbers beside the bars that are on show, by unit. */
const numbers = (page: Page) =>
  page.evaluate(() =>
    Object.fromEntries(window.rts?.bars().map(({ unit, groups }) => [unit, [...groups]]) ?? []),
  );
/** Where the mouse is over nobody. */
const nowhere = async (page: Page) => {
  await page.mouse.move(300, 20);
  await expect.poll(() => numbers(page)).toEqual({});
};

test("units show the numbers of their groups with their health", async ({ page }, info) => {
  const problems = await openAt(page, "gap-held", 1900);
  const { rifles, garrison } = await page.evaluate(() => {
    const ours = window.rts?.state().entities.filter((e) => e.owner === 0) ?? [];
    const rifles = ours.filter((e) => e.kind === "rifle_squad").map((e) => e.unit ?? -1);
    return {
      rifles: [...new Set(rifles)],
      garrison: ours.find((e) => e.inside)?.unit ?? -1,
    };
  });
  const [a = -1, b = -1, c = -1] = rifles;
  await nowhere(page);
  await select(page, [a, b, garrison]);
  await expect.poll(() => numbers(page)).toEqual({ [a]: [], [b]: [], [garrison]: [] });
  await page.keyboard.press("Shift+Digit2");
  await select(page, [a, c]);
  await page.keyboard.press("Shift+Digit1");
  await expect.poll(() => numbers(page)).toEqual({ [a]: [1, 2], [c]: [1] });
  // Saved again, the group has others in it, and that shows at once.
  await select(page, [b, c, garrison]);
  await page.keyboard.press("Shift+Digit1");
  await expect.poll(() => numbers(page)).toEqual({ [b]: [1, 2], [c]: [1], [garrison]: [1, 2] });
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("numbers.png") });
  expect(problems).toEqual([]);
});

test("holding H shows the health of everybody", async ({ page }, info) => {
  const problems = await openAt(page, "skirmish", 500);
  await nowhere(page);
  const everybody = await page.evaluate(() => [
    ...new Set(window.rts?.state().entities.map(({ unit }) => String(unit))),
  ]);
  const shown = async () => Object.keys(await numbers(page));
  await page.keyboard.down("KeyH");
  await expect.poll(async () => (await shown()).sort()).toEqual(everybody.sort());
  await page.screenshot({ path: info.outputPath("everybody.png") });
  await page.keyboard.up("KeyH");
  await expect.poll(shown).toEqual([]);
  // Nobody says that the key was let go while another window has the keyboard.
  await page.keyboard.down("KeyH");
  await expect.poll(shown).toHaveLength(everybody.length);
  await page.evaluate(() => dispatchEvent(new Event("blur")));
  await expect.poll(shown).toEqual([]);
  expect(problems).toEqual([]);
});

/** The bars of structures that are on show, and those of whoever is inside. */
const stack = (page: Page) =>
  page.evaluate(() => ({
    roofs:
      window.rts?.roofs().map(({ structure, owner, health }) => ({ structure, owner, health })) ??
      [],
    inside: window.rts?.bars().flatMap(({ unit, within }) => (within === undefined ? [] : [unit])),
  }));
const NOTHING = { roofs: [], inside: [] };
const over = async (page: Page, x: number, z: number) => {
  const at = await page.evaluate(([x, z]) => window.rts?.onPage(x, z), [x, z] as const);
  await page.mouse.move(at?.x ?? 0, at?.y ?? 0);
};
const structure = (page: Page) =>
  page.evaluate(() => window.rts?.structures()[0] ?? { id: -1, x: 0, z: 0, health: 0 });

test("a bunker shows its health and who is inside, below the mouse or if they are selected", async ({
  page,
}, info) => {
  const problems = await openAt(page, "gap-held", 1900);
  const { id, x, z } = await structure(page);
  const unit = await page.evaluate(
    () => window.rts?.state().entities.find((e) => e.owner === 0 && e.inside)?.unit ?? -1,
  );
  await nowhere(page);
  expect(await stack(page)).toEqual(NOTHING);
  await over(page, x, z);
  const both = { roofs: [{ structure: id, owner: 0, health: 100 }], inside: [unit] };
  await expect.poll(() => stack(page)).toEqual(both);
  // One above the other.
  const [roof, bar] = await page.evaluate(() => [window.rts?.roofs()[0], window.rts?.bars()[0]]);
  expect(bar?.x).toBe(roof?.x);
  await page.screenshot({ path: info.outputPath("bunker.png") });
  await nowhere(page);
  await select(page, [unit]);
  await expect.poll(() => stack(page)).toEqual(both);

  // Empty, it has only its own.
  await page.evaluate(async (unit) => {
    await window.rts?.command(0, { move: { units: [unit], to_cm: [12_800, 15_500] } });
    await window.rts?.step(240);
    await window.rts?.rendered();
  }, unit);
  await select(page, []);
  await over(page, x, z);
  await expect.poll(() => stack(page)).toEqual({ ...both, inside: [] });
  expect(problems).toEqual([]);
});

/** What the bar of the first structure went through, of which each has to be true at once. */
async function follow(page: Page): Promise<number[]> {
  const { x, z } = await structure(page);
  await page.evaluate(([x, z]) => window.rts?.camera({ x, z, distance: 70 }), [x, z] as const);
  await page.waitForTimeout(600);
  await over(page, x, z);
  const seen: number[] = [];
  for (let i = 0; i < 60 && seen.length < 4; i++) {
    await page.evaluate(async () => {
      await window.rts?.step(20);
      await window.rts?.rendered();
    });
    const { health } = await structure(page);
    if (health === 0) break;
    await expect.poll(async () => (await stack(page)).roofs[0]?.health).toBe(health);
    if (seen.at(-1) !== health) seen.push(health);
  }
  expect(seen).toHaveLength(4);
  return seen;
}

test("the bar of a bunker follows every hit", async ({ page }) => {
  const problems = await openAt(page, "bunker-broken", 400);
  const seen = await follow(page);
  expect(seen).toEqual([...seen].sort((a, b) => b - a));
  expect(problems).toEqual([]);
});

test("the bar of a bunker follows its repair", async ({ page }) => {
  const problems = await openAt(page, "more-repairs", 100);
  const seen = await follow(page);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  expect(problems).toEqual([]);
});

test("a bunker of the enemy shows the same, and an unfinished one only its ring", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 1);
  // Out of reach of everybody else.
  const [x, z] = [30, 230];
  await page.evaluate(
    async ([x, z]) => {
      const rts = window.rts;
      if (!rts) return;
      const near = (dx: number, dz: number): [number, number] => [(x + dx) * 100, (z + dz) * 100];
      const before = new Set(rts.state().entities.map(({ unit }) => unit));
      for (const kind of ["engineer_squad", "engineer_squad", "machine_gun_squad"]) {
        await rts.command(1, { spawn: { kind, at_cm: near(0, 8) } });
      }
      await rts.step(1);
      await rts.rendered();
      const fresh = new Map(
        rts
          .state()
          .entities.filter(({ unit }) => !before.has(unit))
          .map(({ unit = -1, kind }) => [unit, kind]),
      );
      const units = [...fresh.keys()].filter((unit) => fresh.get(unit) === "engineer_squad");
      const build = { units, kind: "bunker", at_cm: near(0, 0), towards_cm: near(0, -10) };
      await rts.command(1, { build });
      await rts.step(150);
      rts.camera({ x, z, distance: 70 });
      await rts.rendered();
    },
    [x, z] as const,
  );
  await page.waitForTimeout(600);
  await over(page, x, z);
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.rts?.structures()[0]?.finished)).toBe(false);
  expect(await stack(page)).toEqual(NOTHING);

  await page.evaluate(async () => {
    const rts = window.rts;
    for (let i = 0; i < 40 && !rts?.structures()[0]?.finished; i++) {
      await rts?.step(100);
      await rts?.rendered();
    }
    const guns = rts
      ?.state()
      .entities.filter((e) => e.owner === 1 && e.kind?.startsWith("machine"));
    const units = [guns?.at(-1)?.unit ?? -1];
    await rts?.command(1, { enter: { units, structure: rts.structures()[0]?.id ?? -1 } });
    await rts?.step(300);
    await rts?.rendered();
  });
  await expect
    .poll(() => stack(page))
    .toMatchObject({ roofs: [{ owner: 1, health: 100 }], inside: [expect.any(Number)] });
  await page.waitForTimeout(300);
  await page.screenshot({ path: info.outputPath("theirs.png") });
  expect(problems).toEqual([]);
});
