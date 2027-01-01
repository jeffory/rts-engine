import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { click, placeOf, purse, quarters, step, supplies, units } from "./match.ts";

const orders = (page: Page) => page.locator("#selection .order:visible");
const select = (page: Page, all: number[]) => page.evaluate((all) => window.rts?.select(all), all);
const ours = (page: Page) =>
  page.evaluate(() => window.rts?.structures().filter(({ owner }) => owner === 0) ?? []);
const kinds = (page: Page) =>
  page.evaluate(() => window.rts?.alerts().map(({ kind }) => kind) ?? []);
const cells = (page: Page) => quarters(page).getByRole("button", { name: /^Nest \d/ });

/** The match begins with something else in its file. */
async function changed(page: Page, changes: readonly [from: string, to: string][]): Promise<void> {
  await page.route("**/scenarios/match-regulars.json*", async (route) => {
    const response = await route.fetch();
    let body = await response.text();
    // The file comes as a line of code that holds the text.
    const inCode = (text: string) => text.replaceAll('"', '\\"');
    for (const [from, to] of changes) {
      body = body.replace(inCode(from), inCode(to)).replace(from, to);
    }
    await route.fulfill({ response, body });
  });
}

/** What changes if it begins with these nests as well, in front of the hive. */
function nestsAt(...places: readonly [x: number, z: number][]): [string, string] {
  const nests = places.map(([x, z]) => ({
    ...{ player: 0, kind: "nest" },
    ...{ at_cm: [x * 100, z * 100], towards_cm: [x * 100, 0] },
  }));
  return ['"units": []', `"structures": ${JSON.stringify(nests)}, "units": []`];
}
const withNests = (page: Page, places: readonly [x: number, z: number][]): Promise<void> =>
  changed(page, [nestsAt(...places)]);

test("the swarm is offered only what it can do", async ({ page }) => {
  const problems = await openAt(page, "match-regulars", 1);
  const [packs, carriers] = [await units(page, "carver_pack"), await units(page, "brood_carrier")];
  await select(page, packs);
  const names = [/Move/, /Attack/, /Patrol/, /Guard/, /Stop/, /Nest/];
  await expect(orders(page)).toHaveText(names);
  await expect(page.locator("#selection .order:visible:disabled")).toHaveText([/Nest/]);
  // It never falls back, digs, or lays smoke.
  for (const key of ["y", "Shift+Y", "t", "r", "z", "b"]) {
    await page.keyboard.press(key);
    await page.evaluate(() => window.rts?.rendered());
    await expect(page.locator('#selection .order[aria-pressed="true"]')).toHaveCount(0);
  }
  await expect(orders(page)).toHaveText(names);

  await select(page, carriers);
  await expect(page.locator("#selection .order:visible:disabled")).toHaveText([
    /Attack/,
    /Patrol/,
    /Guard/,
  ]);
  await page.keyboard.press("f");
  await expect(page.locator('#selection .order[aria-pressed="true"]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("a brood carrier turns into a nest where the player clicks", async ({ page }, info) => {
  const problems = await openAt(page, "match-regulars", 1);
  const [carrier = -1] = await units(page, "brood_carrier");
  await select(page, [carrier]);
  const before = await supplies(page);
  await page.keyboard.press("b");
  // The place for a nest is looked for at once. The row is there for the larder.
  const row = page.getByRole("region", { name: "What to build" });
  await expect(row.locator('.to-build[aria-pressed="true"] .name')).toHaveText("Nest");
  const hive = await placeOf(page, 128, 226);
  await page.mouse.move(hive.x, hive.y);
  await expect(page.locator("#work")).toHaveText("It does not fit here");
  const at = await placeOf(page, 128, 204);
  await page.mouse.move(at.x, at.y);
  await expect(page.locator("#work")).toHaveText("Click where it is to grow");
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  // How far it is going to shoot from there.
  await expect.poll(() => page.evaluate(() => window.rts?.ranges().next)).toBe(1);
  await page.screenshot({ path: info.outputPath("where.png") });
  await page.mouse.click(at.x, at.y);
  await step(page, 0.05);
  // On a slow computer the page shows it a little later.
  await expect.poll(async () => before - (await supplies(page))).toBeGreaterThan(40);
  await expect(page.locator("#selection")).toContainText("Going to grow a nest");
  expect(await page.evaluate(() => window.rts?.site())).toBeUndefined();

  // Nobody sees it, and nobody is lost.
  await page.evaluate(() => window.rts?.camera({ x: 60, z: 230 }));
  await expect
    .poll(async () => {
      await step(page, 0.5);
      return units(page, "brood_carrier");
    })
    .toEqual([]);
  // For the simulation it is gone, but one sees it go to the middle and sit down there.
  const settling = () => page.evaluate(() => window.rts?.settling() ?? []);
  expect(await settling()).toHaveLength(1);
  // The page goes on only a little for each step.
  for (let i = 0; i < 20; i++) await step(page, 0.2);
  const [, nest] = await ours(page);
  const [seat] = await settling();
  expect(Math.hypot((seat?.x ?? 0) - (nest?.x ?? 0), (seat?.z ?? 0) - (nest?.z ?? 0))).toBeLessThan(
    0.5,
  );
  expect(await ours(page)).toMatchObject([{ finished: true }, { finished: false }]);
  expect(await kinds(page)).toEqual([]);
  await step(page, 25);
  await expect(page.getByRole("log")).toContainText("Nest is ready");
  expect(await kinds(page)).toEqual(["grown"]);
  expect(problems).toEqual([]);
});

test("a nest that is too expensive has a price that says so, and cannot be placed", async ({
  page,
}) => {
  const problems = await openAt(page, "match-regulars", 1);
  await select(page, await units(page, "brood_carrier"));
  const nest = page.locator("#selection").getByRole("button", { name: /Nest/ });
  await expect(nest).toContainText("50");
  await page.evaluate(() => {
    const hive = window.rts?.structures().find((s) => s.owner === 0)?.id ?? -1;
    return window.rts?.command(0, { train: { structure: hive, kind: "carver_pack" } });
  });
  await page.evaluate(() => {
    const hive = window.rts?.structures().find((s) => s.owner === 0)?.id ?? -1;
    return window.rts?.command(0, { train: { structure: hive, kind: "brood_carrier" } });
  });
  await step(page, 0.05);
  await expect(nest).toContainText(/50 in 0:\d\d/);
  await page.keyboard.press("b");
  await page.evaluate(() => window.rts?.rendered());
  await expect(nest).toHaveAttribute("aria-pressed", "false");
  expect(problems).toEqual([]);
});

/** A nest that belongs to one side, and a squad of the other one that it reaches. */
const NEST_AND_SQUAD = (nest: number): [string, string][] => {
  const at_cm = [15_600, 20_000];
  const structures = [{ player: nest, kind: "nest", at_cm, towards_cm: [15_600, 0] }];
  const units = [{ player: 1 - nest, kind: "rifle_squad", at_cm: [15_600, 15_200] }];
  const all = `"structures": ${JSON.stringify(structures)}, "units": ${JSON.stringify(units)}`;
  return [
    ['"units": []', all],
    [', "computer": true', ""],
  ];
};

test("a nest shoots by itself, and shows how far when it is chosen", async ({ page }, info) => {
  await changed(page, NEST_AND_SQUAD(0));
  const problems = await openAt(page, "match-regulars", 1);
  await page.evaluate(() => window.rts?.camera({ x: 156, z: 180, distance: 75 }));
  const at = await placeOf(page, 156, 200);
  await page.mouse.click(at.x, at.y);
  await expect(quarters(page).getByRole("heading")).toHaveText("Nest");
  const ranges = () => page.evaluate(() => window.rts?.ranges());
  await expect.poll(ranges).toMatchObject({ onGround: true, now: 1 });
  const outside = await page.evaluate(() => window.rts?.outside("now", 156, 135));
  expect(outside).toBeGreaterThan(0);
  expect(outside).toBeLessThan(15);

  // Nobody else is near enough to hurt them.
  const left = () =>
    page.evaluate(() => {
      const all = window.rts?.state().entities.filter((e) => (e.z ?? 0) > 100) ?? [];
      return all.filter((e) => e.owner === 1).length;
    });
  await step(page, 0.5);
  expect(await left()).toBe(8);
  await step(page, 12);
  await page.screenshot({ path: info.outputPath("spikes.png") });
  expect(await left()).toBeLessThan(8);

  await select(page, await units(page, "brood_carrier"));
  await page.locator("#selection").getByRole("button", { name: /Nest/ }).hover();
  const card = page.getByRole("tooltip");
  await expect(card).toContainText(/Shoots spikes up to \d+ m by itself, once it is grown/);
  await expect(card).toContainText("Useless againstTanks");
  await page.screenshot({ path: info.outputPath("card.png") });
  expect(problems).toEqual([]);
});

test("whoever is about to attack a nest is told that it shoots", async ({ page }) => {
  await changed(page, [
    ['"side": "swarm"', '"side": "the other"'],
    ['"side": "regulars"', '"side": "swarm"'],
    ['"side": "the other"', '"side": "regulars"'],
    ...NEST_AND_SQUAD(1),
  ]);
  const problems = await openAt(page, "match-regulars", 1);
  await step(page, 0.5);
  await page.evaluate(() => window.rts?.camera({ x: 156, z: 180, distance: 75 }));
  await select(page, [0]);
  const at = await placeOf(page, 156, 200);
  await page.mouse.move(at.x, at.y);
  await expect(page.locator("#sign")).toHaveText(/^Tear it down. It shoots up to \d+ m$/);
  expect(problems).toEqual([]);
});

test("a double click chooses all nests, and they share what is trained", async ({ page }, info) => {
  await withNests(page, [
    [108, 212],
    [128, 206],
    [148, 212],
  ]);
  const problems = await openAt(page, "match-regulars", 1);
  const at = await placeOf(page, 128, 206);
  await page.mouse.click(at.x, at.y);
  await expect(quarters(page).getByRole("heading")).toHaveText("Nest");
  // The next click is another one, and not the second of these.
  await page.waitForTimeout(400);
  await page.mouse.dblclick(at.x, at.y);
  await expect(quarters(page).getByRole("heading")).toHaveText("3 nests");
  await expect(cells(page)).toHaveCount(3);

  // Supplies for three packs, and soon for a fourth.
  await step(page, 12);
  // One each, although the page hears of a new queue only a tick later.
  for (let i = 0; i < 3; i++) await page.keyboard.press("r");
  await step(page, 0.05);
  await expect(cells(page)).toHaveText(["1", "1", "1"]);
  // Of five there is supplies for one a little later.
  await step(page, 4);
  await page.keyboard.press("Shift+R");
  await step(page, 0.05);
  await expect(cells(page)).toHaveText(["2", "1", "1"]);
  await expect(quarters(page)).toContainText("4 in training, the next in 0:05");
  expect(await supplies(page)).toBeLessThan(30);
  await page.keyboard.press("Delete");
  await step(page, 0.05);
  await expect(cells(page)).toHaveText(["1", "1", "1"]);

  await click(page, 128, 196, "right");
  await step(page, 0.05);
  await expect(quarters(page)).toContainText("New units go to the mark");
  await page.screenshot({ path: info.outputPath("nests.png") });
  const before = await units(page, "carver_pack");
  await step(page, 14);
  const fresh = (await units(page, "carver_pack")).filter((unit) => !before.includes(unit));
  expect(fresh).toHaveLength(3);
  const far = await page.evaluate((fresh) => {
    const all = window.rts?.state().entities.filter((e) => fresh.includes(e.unit ?? -1)) ?? [];
    return Math.max(...all.map((e) => Math.hypot((e.x ?? 0) - 128, (e.z ?? 0) - 196)));
  }, fresh);
  expect(far).toBeLessThan(14);

  await cells(page).nth(1).click();
  await expect(quarters(page).getByRole("heading")).toHaveText("Nest");
  await page.keyboard.press("Tab");
  await expect(quarters(page).getByRole("heading")).toHaveText("Hive");
  await page.keyboard.press("Tab");
  await expect(quarters(page).getByRole("heading")).toHaveText("3 nests");
  expect(problems).toEqual([]);
});

test("whoever plays the swarm hears about the hive, and not about a base", async ({ page }) => {
  test.setTimeout(90_000);
  const problems = await openAt(page, "match-regulars", 1);
  await expect(purse(page)).toContainText("25/230");
  const card = page.getByRole("dialog");
  for (let minute = 0; minute < 25 && !(await card.isVisible()); minute++) await step(page, 60);
  await expect(card.getByRole("heading")).toHaveText("You lost");
  await expect(card).toContainText("Your hive has fallen");
  expect(await page.evaluate(() => window.rts?.alerts().length)).toBe(0);
  expect(problems).toEqual([]);
});

test("packs go for whoever shoots from afar and come back, and Stop says how to keep them there", async ({
  page,
}, info) => {
  const [x, z] = [94, 196];
  const packs = [-9, 0, 9].map((east) => ({
    ...{ player: 0, kind: "carver_pack" },
    at_cm: [(x + east) * 100, z * 100],
  }));
  const squads = [
    { player: 1, kind: "rifle_squad", at_cm: [x * 100, 15_500] },
    { player: 1, kind: "rifle_squad", at_cm: [22_000, 3_000] },
  ];
  await changed(page, [
    ['"units": []', `"units": ${JSON.stringify([...packs, ...squads])}`],
    [', "computer": true', ""],
  ]);
  const problems = await openAt(page, "match-regulars", 1);
  await page.evaluate(() => window.rts?.camera({ x: 94, z: 180 }));
  const near = async (metres: number) => {
    const all = await page.evaluate(() => window.rts?.state().entities ?? []);
    const beside = (e: (typeof all)[number]) => Math.hypot((e.x ?? 0) - x, (e.z ?? 0) - z) < metres;
    return all.filter((e) => e.kind === "carver_pack" && e.owner === 0 && beside(e));
  };
  const ours = [...new Set((await near(20)).map((e) => e.unit ?? -1))];
  await select(page, ours);
  const count = async (metres: number) =>
    (await near(metres)).filter((e) => ours.includes(e.unit ?? -1)).length;
  const until = async (so: () => Promise<boolean>) => {
    for (let i = 0; i < 120 && !(await so()); i++) await step(page, 0.25);
    expect(await so()).toBe(true);
  };
  await until(async () => (await count(30)) < (await count(100)) / 2);
  await page.screenshot({ path: info.outputPath("goes.png") });
  await until(async () => (await count(18)) === (await count(100)));
  expect(await count(18)).toBeGreaterThan(6);
  await page.screenshot({ path: info.outputPath("back.png") });

  await orders(page).filter({ hasText: "Stop" }).hover();
  await expect(page.locator(".order-card")).toContainText("no longer go for whoever shoots");
  await page.screenshot({ path: info.outputPath("stop.png") });
  expect(problems).toEqual([]);
});

test("losses in many places are one line, and a nest that is attacked keeps its own", async ({
  page,
}, info) => {
  const nest = { player: 0, kind: "nest", at_cm: [6_000, 18_000], towards_cm: [6_000, 0] };
  const at = (player: number, kind: string, x: number, z: number) => ({
    ...{ player, kind },
    at_cm: [x * 100, z * 100],
  });
  // One pack after the other falls, each somewhere else.
  const places = [90, 130, 170, 210];
  const units = [
    ...places.flatMap((x) => [
      at(0, "carver_pack", x, 170),
      at(1, "rifle_squad", x - 4, 140),
      at(1, "rifle_squad", x + 4, 140),
    ]),
    at(1, "machine_gun_squad", 60, 150),
    at(1, "machine_gun_squad", 52, 150),
  ];
  await changed(page, [
    ['"units": []', `"structures": ${JSON.stringify([nest])}, "units": ${JSON.stringify(units)}`],
    [', "computer": true', ""],
  ]);
  const problems = await openAt(page, "match-regulars", 1);
  await page.evaluate(() => window.rts?.camera({ x: 200, z: 240 }));
  const lines = page.getByRole("log").locator(".alert");
  const lost = lines.filter({ hasText: "Lost" });
  const raid = lines.filter({ hasText: "Nest under attack" });
  const all = lost.filter({ hasText: /[34] carver packs/ });
  for (let i = 0; i < 80 && (await all.count()) + (await raid.count()) < 2; i++) {
    await step(page, 0.5);
    expect(await lost.count()).toBeLessThan(2);
  }
  await expect(all).toHaveCount(1);
  await expect(raid).toHaveCount(1);
  await page.screenshot({ path: info.outputPath("lost.png") });
  expect(problems).toEqual([]);
});

test("the hive trains a breaker, whose card says what it is for and what stops it", async ({
  page,
}, info) => {
  await changed(page, [[', "computer": true', ""], nestsAt([104, 204], [152, 204])]);
  const problems = await openAt(page, "match-regulars", 1);
  // There is not enough for one at the beginning.
  await step(page, 60);
  const hive = await placeOf(page, 128, 226);
  await page.mouse.click(hive.x, hive.y);
  const offer = quarters(page).getByRole("button", { name: /Breaker/ });
  await expect(offer).toBeEnabled();
  await offer.hover();
  const card = page.locator("#card");
  await expect(card.locator("h3")).toHaveText("Breaker");
  await expect(card).toContainText("launchers stop it");
  await expect(card.locator(".well")).toContainText("Tanks");
  await page.screenshot({ path: info.outputPath("card.png") });
  await page.keyboard.press("y");
  await step(page, 0.05);
  await expect(quarters(page).getByRole("button", { name: "Breaker: cancel" })).toBeVisible();
  await step(page, 30);
  const [breaker = -1] = await units(page, "breaker");
  expect(breaker).toBeGreaterThanOrEqual(0);
  await select(page, [breaker]);
  await expect(page.locator("#selection")).toContainText("Breaker");
  await page.screenshot({ path: info.outputPath("breaker.png") });
  expect(problems).toEqual([]);
});

test("the hive has no breakers before two nests are grown", async ({ page }, info) => {
  await changed(page, [[', "computer": true', ""], nestsAt([104, 204])]);
  const problems = await openAt(page, "match-regulars", 1);
  await click(page, 128, 226);
  const offer = quarters(page).getByRole("button", { name: /Breaker/ });
  const why = offer.locator(".why");
  await expect(why).toHaveText("Needs 2 nests");
  await expect(why).toBeVisible();
  await offer.hover();
  await expect(page.locator("#card")).toContainText("Needs 2 nests first.");
  await page.screenshot({ path: info.outputPath("locked.png") });
  const said = purse(page).getByRole("status");
  const before = await supplies(page);
  await page.keyboard.press("y");
  await expect(said).toHaveText("Needs 2 nests first");
  await step(page, 0.05);
  expect(await supplies(page)).toBe(before);

  await page.evaluate(
    (units) =>
      window.rts?.command(0, {
        build: { units, kind: "nest", at_cm: [15_200, 20_400], towards_cm: [15_200, 0] },
      }),
    await units(page, "brood_carrier"),
  );
  const nests = async () => (await ours(page)).filter(({ finished }) => finished).length - 1;
  await step(page, 15);
  expect(await nests()).toBe(1);
  await expect(why).toBeVisible();
  for (let i = 0; i < 40 && (await nests()) < 2; i++) await step(page, 2);
  expect(await nests()).toBe(2);
  await expect(why).toBeHidden();
  await page.mouse.move(800, 300);
  await offer.hover();
  await expect(page.locator("#card h3")).toHaveText("Breaker");
  await expect(page.locator("#card")).not.toContainText("Needs");
  await page.screenshot({ path: info.outputPath("open.png") });
  const dear = () => offer.evaluate((button) => button.classList.contains("dear"));
  for (let i = 0; i < 60 && (await dear()); i++) await step(page, 2);
  await page.keyboard.press("y");
  await step(page, 0.05);
  await expect(quarters(page).getByRole("button", { name: "Breaker: cancel" })).toBeVisible();
  expect(problems).toEqual([]);
});

test("a breaker goes ahead of the packs and hammers the tank", async ({ page }, info) => {
  const at = (player: number, kind: string, x: number, z: number) => ({
    ...{ player, kind },
    at_cm: [x * 100, z * 100],
  });
  const field = [
    at(0, "carver_pack", 86, 212),
    at(0, "breaker", 94, 212),
    at(0, "carver_pack", 102, 212),
    at(1, "heavy_vehicle", 128, 128),
  ];
  await changed(page, [
    ['"units": []', `"units": ${JSON.stringify(field)}`],
    [', "computer": true', ""],
  ]);
  const problems = await openAt(page, "match-regulars", 1);
  await page.evaluate(() => window.rts?.camera({ x: 94, z: 165, distance: 60 }));
  const [breaker = -1] = await units(page, "breaker");
  const packs = (await units(page, "carver_pack")).slice(0, 2);
  await page.evaluate(
    (units) =>
      window.rts?.command(0, {
        move: { units, to_cm: [12_800, 12_600], attack: true, together: true },
      }),
    [breaker, ...packs],
  );
  const ahead = () =>
    page.evaluate(
      ([breaker, packs]) => {
        const all = window.rts?.state().entities ?? [];
        const front = (units: number[]) =>
          Math.min(...all.filter((e) => units.includes(e.unit ?? -1)).map((e) => e.z ?? 0));
        return front(packs) - front([breaker]);
      },
      [breaker, packs] as const,
    );
  await step(page, 8);
  expect(await ahead()).toBeGreaterThan(2);
  await page.screenshot({ path: info.outputPath("ahead.png") });
  // Nothing as long as it is out of sight.
  const tank = () =>
    page.evaluate(
      () => window.rts?.state().entities.find((e) => e.kind === "heavy_vehicle")?.health ?? null,
    );
  for (let i = 0; i < 40 && (await tank()) === null; i++) await step(page, 0.5);
  const whole = (await tank()) ?? 0;
  expect(whole).toBeGreaterThan(0);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 130, distance: 45 }));
  // No blade takes nearly as much at once.
  let last = whole;
  let hardest = 0;
  const doing = () =>
    page.evaluate(
      (breaker) => window.rts?.state().entities.find((e) => e.unit === breaker)?.doing ?? "",
      breaker,
    );
  const seen = new Set<string>();
  // After a step of more than three ticks the page leaves out the blows at its beginning.
  for (let i = 0; i < 200 && hardest < whole / 5; i++) {
    await step(page, 0.15);
    seen.add(await doing());
    const now = (await tank()) ?? last;
    hardest = Math.max(hardest, last - now);
    last = now;
  }
  expect(hardest).toBeGreaterThanOrEqual(whole / 5);
  // One sees the hammers go up, and come down.
  expect([...seen]).toEqual(expect.arrayContaining(["walk", "raise", "strike"]));
  await page.screenshot({ path: info.outputPath("tank.png") });
  expect(problems).toEqual([]);
});

const buildings = (page: Page, kind: string) =>
  page.evaluate((kind) => window.rts?.buildings().filter((one) => one.kind === kind) ?? [], kind);

test("a nest is seen to grow, and new packs climb out of the ground beside it", async ({
  page,
}, info) => {
  await changed(page, [[', "computer": true', ""]]);
  const problems = await openAt(page, "match-regulars", 1);
  const programs = await page.evaluate(() => window.rts?.cost().programs);
  await select(page, await units(page, "brood_carrier"));
  await page.keyboard.press("b");
  await click(page, 128, 204);
  const grown = async () => (await buildings(page, "nest"))[0]?.grown ?? 0;
  for (let i = 0; i < 60 && (await grown()) === 0; i++) await step(page, 0.5);
  const sizes: number[] = [];
  for (let i = 0; i < 7; i++) {
    sizes.push(await grown());
    await page.screenshot({ path: info.outputPath(`grows-${i}.png`) });
    await step(page, 4);
  }
  expect(sizes).toEqual([...sizes].sort((a, b) => a - b));
  expect(new Set(sizes).size).toBeGreaterThan(5);
  // After a long step the page still draws what was there before it.
  await step(page, 0.5);
  expect(await grown()).toBe(1);

  // Those who were there from the beginning do not climb out of anything.
  const climbing = () => page.evaluate(() => window.rts?.climbing() ?? 0);
  expect(await climbing()).toBe(0);
  await page.evaluate(() => {
    const nest = window.rts?.structures().find((s) => s.owner === 0 && s.x === 128 && s.z === 204);
    return window.rts?.command(0, { train: { structure: nest?.id ?? -1, kind: "carver_pack" } });
  });
  let most = 0;
  for (let i = 0; i < 60; i++) {
    await step(page, 0.2);
    const now = await climbing();
    if (now > most) await page.screenshot({ path: info.outputPath("climbs.png") });
    most = Math.max(most, now);
  }
  expect(most).toBeGreaterThan(6);
  expect(await climbing()).toBe(0);
  expect(await page.evaluate(() => window.rts?.cost().programs)).toBe(programs);
  expect(problems).toEqual([]);
});

/** Tanks shoot at a nest and at the hive, and nobody else does anything. */
async function shelled(page: Page): Promise<string[]> {
  const tanks = Array.from({ length: 12 }, (_, i) => ({
    ...{ player: 1, kind: "heavy_vehicle" },
    at_cm: [9_600 + 600 * i, 19_700],
  }));
  const nest = { player: 0, kind: "nest", at_cm: [10_800, 21_400], towards_cm: [10_800, 0] };
  await changed(page, [
    ['"units": []', `"structures": ${JSON.stringify([nest])}, "units": ${JSON.stringify(tanks)}`],
    [', "computer": true', ""],
  ]);
  const problems = await openAt(page, "match-regulars", 1);
  await page.evaluate(async () => {
    const tanks = window.rts?.state().entities.filter((e) => e.kind === "heavy_vehicle") ?? [];
    for (const [i, unit] of [...new Set(tanks.map((e) => e.unit ?? -1))].entries()) {
      const at_cm: [number, number] = i < 3 ? [10_800, 21_400] : [12_800, 23_000];
      await window.rts?.command(1, { fire_at: { units: [unit], at_cm } });
    }
  });
  return problems;
}

test("a destroyed nest and a destroyed hive fall apart and stay there", async ({ page }, info) => {
  test.setTimeout(90_000);
  const problems = await shelled(page);
  await page.evaluate(() => window.rts?.camera({ x: 122, z: 224, distance: 60, heading: 0 }));
  expect(await buildings(page, "hive")).toMatchObject([{ grown: 1, ruined: 0 }]);
  const ruins = async () =>
    (await page.evaluate(() => window.rts?.buildings() ?? [])).filter(({ ruined }) => ruined > 0);
  // Parts come off before it falls.
  let hurt = 0;
  for (let i = 0; i < 240 && (await ruins()).length < 2; i++) {
    await step(page, 0.5);
    const standing = (await buildings(page, "hive")).filter(({ ruined }) => ruined === 0);
    hurt = Math.max(hurt, ...standing.map(({ fallen }) => fallen));
  }
  expect(hurt).toBeGreaterThan(2);
  await page.screenshot({ path: info.outputPath("falls.png") });
  await step(page, 6);
  expect(await ruins()).toMatchObject([
    { kind: "nest", ruined: 1, fallen: 12 },
    { kind: "hive", ruined: 1, fallen: 9 },
  ]);
  await page.screenshot({ path: info.outputPath("ruins.png") });
  expect(problems).toEqual([]);
});

for (const [where, camera, least, most] of [
  ["is seen to the end before the card comes", { x: 128, z: 224 }, 3500, 7000],
  ["out of sight does not hold up the card", { x: 60, z: 60 }, 1500, 3400],
] as const) {
  test(`the fall of the hive ${where}`, async ({ page }, info) => {
    test.setTimeout(90_000);
    const problems = await shelled(page);
    await page.evaluate((at) => window.rts?.camera({ ...at, distance: 60 }), camera);
    const health = () =>
      page.evaluate(() => window.rts?.structures().find((s) => s.x === 128 && s.z === 230)?.health);
    for (let i = 0; i < 400 && ((await health()) ?? 0) > 12; i++) await step(page, 0.2);
    // Only a battle that goes on waits with the card.
    const { fell, down, card } = await page.evaluate(async () => {
      const at = { fell: 0, down: 0, card: 0 };
      await window.rts?.resume(1);
      while (at.card === 0) {
        const now = await new Promise<number>(requestAnimationFrame);
        const hive = window.rts?.buildings().find(({ kind }) => kind === "hive");
        if (hive && hive.ruined > 0) at.fell ||= now;
        if (hive?.ruined === 1 && hive.fallen === 9) at.down ||= now;
        if (!document.getElementById("outcome")?.hidden) at.card = now;
      }
      return at;
    });
    await page.screenshot({ path: info.outputPath("card.png") });
    await expect(page.getByRole("dialog")).toContainText("Your hive has fallen");
    expect(card - fell).toBeGreaterThan(least);
    expect(card - fell).toBeLessThan(most);
    if (least > 2600) expect(card - down).toBeGreaterThan(1500);
    expect(problems).toEqual([]);
  });
}
