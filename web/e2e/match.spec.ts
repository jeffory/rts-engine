import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectApart, select } from "./apart.ts";
import { cameraStill, openAt } from "./battle.ts";
import { click, placeOf, purse, quarters, step, supplies, units, withMore } from "./match.ts";

/** What comes in every minute, as that part of the page says. */
const rate = async (part: Locator) =>
  Number(/\+(\d+) a minute/.exec((await part.textContent()) ?? "")?.[1]);
const waiting = (page: Page) => quarters(page).getByRole("button", { name: /: cancel$/ });
/** Without it there are no tank works, whatever they cost. */
const POOL = [{ player: 0, kind: "motor_pool", at: [160, 226] }] as const;
/** Its box has no width, so that whatever is in it stands in the middle. */
const signs = (page: Page) => page.locator(".point-sign:not([hidden])");

test("what is spent shows above the map, and what is missing in the same place", async ({
  page,
}, info) => {
  await withMore(page, "match-swarm", [], POOL);
  const problems = await openAt(page, "match-swarm", 1);
  const said = purse(page).getByRole("status");
  const [panel, map] = [
    await purse(page).boundingBox(),
    await page.locator("#minimap").boundingBox(),
  ];
  const below = (map?.y ?? 0) - (panel?.y ?? 0) - (panel?.height ?? 0);
  expect(below).toBeGreaterThan(0);
  expect(below).toBeLessThan(20);
  expect(panel?.x).toBeCloseTo(map?.x ?? 0, 0);
  expect(panel?.width).toBeCloseTo(map?.width ?? 0, 0);

  const before = await supplies(page);
  await page.keyboard.press("Tab");
  await page.keyboard.press("r");
  await step(page, 0.05);
  const price = before - (await supplies(page));
  await expect(purse(page).locator(".change")).toHaveText([`−${price}`]);
  await page.keyboard.press("Delete");
  await step(page, 0.05);
  await expect(purse(page).locator(".change").last()).toHaveText(`+${price}`);
  await expect(said).toBeEmpty();
  await expect(purse(page).locator(".change")).toHaveCount(0);

  // It costs all that there is, and a little had to be paid already.
  await page.keyboard.press("r");
  await step(page, 0.05);
  await page.keyboard.press("Escape");
  await select(page, await units(page, "engineer_squad"));
  await page.keyboard.press("b");
  await page.keyboard.press("i");
  await expect(said).toHaveText(/^\d+ short, in 0:\d\d$/);
  await page.screenshot({ path: info.outputPath("short.png") });
  await expect(said).toBeEmpty();
  expect(problems).toEqual([]);
});

test("a full army says so above the map", async ({ page }, info) => {
  const army = purse(page).locator(".army");
  await openAt(page, "match-swarm", 1);
  await expect(army).toHaveText("26/150");
  await expect(army).not.toHaveClass(/full/);
  const squads = Array.from({ length: 16 }, (_, i) => {
    return { player: 0, kind: "rifle_squad", at: [90 + 5 * i, 210] } as const;
  });
  await withMore(page, "match-swarm", squads);
  const problems = await openAt(page, "match-swarm", 1);
  const said = purse(page).getByRole("status");
  await expect(army).toHaveText("154/150");
  await expect(army).toHaveClass(/full/);
  await expect(said).toBeEmpty();
  await page.keyboard.press("Tab");
  const before = await supplies(page);
  await page.keyboard.press("r");
  await expect(said).toHaveText("The army is full");
  await page.screenshot({ path: info.outputPath("full.png") });
  await step(page, 0.05);
  expect(await supplies(page)).toBe(before);
  expect(problems).toEqual([]);
});

for (const [scenario, building] of [
  ["match-swarm", "barracks"],
  ["match-regulars", "nest"],
] as const) {
  test(`nothing covers anything else in ${scenario}, at any size`, async ({ page }, info) => {
    test.slow();
    // Far from here two buildings are shot at, and each has an alert of its own.
    const places = [40, 215];
    await withMore(
      page,
      scenario,
      places.map((x) => ({ player: 1, kind: "heavy_vehicle", at: [x, 50] })),
      places.map((x) => ({ player: 0, kind: building, at: [x, 80] })),
    );
    await openAt(page, scenario, 1);
    await page.addStyleTag({ content: "#dev { display: none }" });
    await expect
      .poll(async () => {
        await step(page, 1);
        return page.locator("#alerts button").count();
      })
      .toBeGreaterThan(1);
    const all = await page.evaluate(() => {
      const ours = window.rts?.state().entities.filter((e) => e.owner === 0) ?? [];
      return [...new Set(ours.map(({ unit }) => unit ?? -1))];
    });
    await select(page, all);
    for (const group of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      await page.keyboard.press(`Shift+Digit${group}`);
    }
    await page.keyboard.press("=");
    await page.screenshot({ path: info.outputPath("apart.png") });
    await expectApart(page, all);
  });
}

test("a chosen building trains whoever can be paid for, and sends them to its mark", async ({
  page,
}, info) => {
  const problems = await openAt(page, "match-swarm", 1);
  const before = await supplies(page);
  expect(await rate(purse(page))).toBeGreaterThan(30);
  await expect(quarters(page)).toBeHidden();
  await click(page, 128, 230);
  await expect(quarters(page)).toContainText("Command post");
  await expect(quarters(page)).toContainText("Trains nobody");

  // The whole price is due at once, and comes back.
  await page.keyboard.press("r");
  await step(page, 0.05);
  await expect(waiting(page)).toHaveCount(1);
  const price = before - (await supplies(page));
  expect(price).toBeGreaterThan(20);
  await page.keyboard.press("r");
  await step(page, 0.05);
  await expect(waiting(page)).toHaveCount(2);
  await waiting(page).first().click();
  await step(page, 0.05);
  await expect(waiting(page)).toHaveCount(1);
  expect(await supplies(page)).toBe(before - price);

  await click(page, 146, 226, "right");
  await step(page, 1);
  await expect(quarters(page)).toContainText("New units go to the mark");
  await page.screenshot({ path: info.outputPath("training.png") });
  expect(await units(page, "engineer_squad")).toHaveLength(1);
  await step(page, 32);
  const [, fresh] = await units(page, "engineer_squad");
  const at = await page.evaluate(
    (unit) => window.rts?.state().entities.find((e) => e.unit === unit),
    fresh,
  );
  expect(Math.hypot((at?.x ?? 0) - 146, (at?.z ?? 0) - 226)).toBeLessThan(6);

  // Units and a building are never selected at once.
  await page.evaluate((unit) => window.rts?.select([unit]), fresh ?? -1);
  await expect(quarters(page)).toBeHidden();
  await click(page, 128, 230);
  await expect(quarters(page)).toBeVisible();
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(quarters(page)).toBeHidden();
  expect(problems).toEqual([]);
});

test("the queue has five places, and a click takes out whoever stands there", async ({
  page,
}, info) => {
  const problems = await openAt(page, "match-swarm", 1);
  await page.keyboard.press("Tab");
  const places = quarters(page).getByRole("list", { name: "In training" }).getByRole("button");
  await expect(places).toHaveCount(5);
  await expect(places.first()).toBeDisabled();
  const tab = quarters(page).getByRole("button", { name: /^Command post, \d in training$/ });
  await expect(tab).toBeHidden();

  for (let i = 0; i < 5; i++) await page.keyboard.press("r");
  await step(page, 5);
  await expect(waiting(page)).toHaveCount(5);
  await expect(tab).toHaveAccessibleName("Command post, 5 in training");
  await expect(tab).toHaveAttribute("aria-pressed", "true");
  const offer = quarters(page).getByRole("button", { name: /Queue full/ });
  await expect(offer).toBeVisible();
  const far = await quarters(page)
    .getByRole("list", { name: "In training" })
    .getByRole("listitem")
    .first()
    .evaluate((place) => Number.parseInt(place.style.getPropertyValue("--h"), 10));
  expect(far).toBeGreaterThan(10);

  // It says what comes back before it is done.
  const third = places.nth(2);
  await expect(third.getByText(/^\+\d+$/)).toBeHidden();
  await third.hover();
  const back = Number(await third.getByText(/^\+\d+$/).textContent());
  await expect(third.getByText(`+${back}`)).toBeVisible();
  await page.screenshot({ path: info.outputPath("places.png") });
  const before = await supplies(page);
  await third.click();
  await step(page, 0.05);
  await expect(waiting(page)).toHaveCount(4);
  await expect(offer).toBeHidden();
  expect((await supplies(page)) - before).toBeGreaterThanOrEqual(back);
  expect(problems).toEqual([]);
});

test("Tab chooses a building that trains somebody, if no units are selected", async ({ page }) => {
  const problems = await openAt(page, "match-swarm", 1);
  await page.keyboard.press("Tab");
  await expect(quarters(page)).toContainText("Command post");
  await page.keyboard.press("Escape");
  await expect(quarters(page)).toBeHidden();
  await page.keyboard.press("Shift+Tab");
  await expect(quarters(page)).toContainText("Command post");
  await page.keyboard.press("Escape");

  // With units selected it goes through their kinds, as always.
  const [rifles = -1] = await units(page, "rifle_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), rifles);
  await page.keyboard.press("Tab");
  await expect(quarters(page)).toBeHidden();
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([rifles]);
  expect(problems).toEqual([]);
});

test("buildings show their price, and one that is too expensive cannot be chosen", async ({
  page,
}, info) => {
  await withMore(page, "match-swarm", [], POOL);
  const problems = await openAt(page, "match-swarm", 1);
  const [engineers = -1] = await units(page, "engineer_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), engineers);
  await page.keyboard.press("b");
  const row = page.getByRole("region", { name: "What to build" });
  await expect(row.locator(".to-build:visible .name")).toHaveText([
    "Barracks",
    "Motor pool",
    "Tank works",
    "Drone hangar",
    "Landing pad",
  ]);
  await expect(row.getByRole("button", { name: /Barracks/ })).toContainText("100");
  // It costs all that there is, and a little had to be paid already.
  await page.evaluate(() => {
    const main = window.rts?.structures().find(({ x, z }) => x === 128 && z === 230)?.id ?? -1;
    return window.rts?.command(0, { train: { structure: main, kind: "engineer_squad" } });
  });
  await step(page, 0.05);
  await expect(row.getByRole("button", { name: /Tank works/ })).toContainText(/in 0:\d\d/);
  await page.screenshot({ path: info.outputPath("prices.png") });
  await page.keyboard.press("i");
  expect(await page.evaluate(() => window.rts?.site())).toBeUndefined();

  const before = await supplies(page);
  await page.keyboard.press("t");
  await cameraStill(page);
  const at = await page.evaluate(() => window.rts?.onPage(104, 226));
  await page.mouse.move(at?.x ?? 0, at?.y ?? 0);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  await page.mouse.click(at?.x ?? 0, at?.y ?? 0);
  await step(page, 0.05);
  // On a slow computer the page shows it a little later.
  await expect.poll(async () => before - (await supplies(page))).toBeGreaterThan(90);
  expect(problems).toEqual([]);
});

test("a building that needs another one opens once that is finished", async ({ page }, info) => {
  await withMore(page, "match-swarm", [], [], { led: false });
  const problems = await openAt(page, "match-swarm", 1);
  await select(page, await units(page, "engineer_squad"));
  await page.keyboard.press("b");
  const row = page.getByRole("region", { name: "What to build" });
  const offer = (name: RegExp) => row.getByRole("button", { name });
  const [barracks, pool, works] = [/Barracks/, /Motor pool/, /Tank works/].map(offer) as [
    Locator,
    Locator,
    Locator,
  ];
  const said = purse(page).getByRole("status");
  const card = page.locator("#card");
  await expect(barracks).not.toHaveClass(/locked/);
  await expect(barracks.locator(".arrow")).toBeHidden();
  // The price stays, and is not red, as money is not what is missing.
  for (const [locked, price] of [
    [pool, "180"],
    [works, "300"],
  ] as const) {
    await expect(locked).toHaveClass(/locked/);
    await expect(locked).not.toHaveClass(/dear/);
    await expect(locked.locator(".costs")).toHaveText(price);
    await expect(locked.locator(".arrow")).toBeVisible();
  }
  await page.keyboard.press("u");
  await expect(said).toHaveText("Needs barracks first");
  expect(await page.evaluate(() => window.rts?.site())).toBeUndefined();
  await works.hover();
  await expect(card).toContainText("Needs a motor pool first.");
  await page.screenshot({ path: info.outputPath("locked.png") });
  await works.click();
  await expect(said).toHaveText("Needs a motor pool first");
  expect(await page.evaluate(() => window.rts?.site())).toBeUndefined();

  await page.keyboard.press("t");
  const at = await placeOf(page, 104, 226);
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  await page.mouse.click(at.x, at.y);
  const built = () =>
    page.evaluate(() => window.rts?.structures().find(({ x }) => Math.abs(x - 104) < 1)?.finished);
  await expect
    .poll(async () => {
      await step(page, 0.05);
      return built();
    })
    .toBe(false);
  await page.keyboard.press("b");
  await step(page, 5);
  expect(await built()).toBe(false);
  await expect(pool).toHaveClass(/locked/);
  for (let i = 0; i < 60 && !(await built()); i++) await step(page, 2);
  expect(await built()).toBe(true);
  await expect(pool).not.toHaveClass(/locked/);
  await expect(works).toHaveClass(/locked/);
  await page.screenshot({ path: info.outputPath("open.png") });
  await page.keyboard.press("u");
  await page.mouse.move(at.x, at.y - 60);
  await expect.poll(() => page.evaluate(() => window.rts?.site() !== undefined)).toBe(true);
  expect(problems).toEqual([]);
});

test("whoever goes on right after the click still gets the building", async ({ page }) => {
  const problems = await openAt(page, "match-swarm", 1);
  const [engineers = -1] = await units(page, "engineer_squad");
  await page.evaluate((unit) => window.rts?.select([unit]), engineers);
  await page.keyboard.press("b");
  await page.keyboard.press("t");
  const at = await placeOf(page, 104, 226);
  await page.mouse.move(at.x, at.y);
  await expect.poll(() => page.evaluate(() => window.rts?.site()?.fits)).toBe(true);
  await page.mouse.down();
  // Faster than the simulation can say whether it fits: B again, and a bunker.
  await page.evaluate(({ x, y }) => {
    const where = { button: 0, pointerId: 1, clientX: x, clientY: y, bubbles: true };
    document.elementFromPoint(x, y)?.dispatchEvent(new PointerEvent("pointerup", where));
    for (const code of ["KeyB", "KeyZ"]) {
      const key = { code, key: code.slice(3).toLowerCase(), bubbles: true };
      document.body.dispatchEvent(new KeyboardEvent("keydown", key));
    }
  }, at);
  await page.mouse.up();
  const given = async () => {
    await step(page, 0.05);
    const { commands } = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}") as {
      commands: { player: number; action: object }[];
    };
    return commands.filter(({ player }) => player === 0).map(({ action }) => action);
  };
  await expect.poll(given).toMatchObject([{ build: { units: [engineers], kind: "barracks" } }]);
  // And the bunker waits for its place.
  const row = page.getByRole("region", { name: "What to build" });
  await expect(row.getByRole("button", { name: /Bunker/ })).toHaveAttribute("aria-pressed", "true");
  expect(problems).toEqual([]);
});

/** The two sides with the most kinds of buildings, and one of each for the player. */
const TOWNS = [
  ["match-swarm", ["barracks", "motor_pool", "tank_works", "drone_hangar"]],
  ["match-swarm:guild,swarm", ["shift_house", "conversion_yard", "crusher"]],
] as const;
for (const [match, kinds] of TOWNS) {
  test(`in a small window nothing of ${match} is cut off or below the minimap`, async ({
    page,
  }, info) => {
    const places = [96, 160, 192, 64].map((x) => [x, 230] as const);
    const town = kinds.map((kind, i) => ({ player: 0, kind, at: places[i] ?? places[0] }));
    await withMore(page, "match-swarm", [], town as Parameters<typeof withMore>[3]);
    const problems = await openAt(page, match, 1);
    await page.evaluate(() => window.rts?.select([]));
    await page.keyboard.press("Tab");
    const groups = quarters(page).locator(".build-group");
    await expect(groups).toHaveCount(1 + kinds.length);
    /** What goes beyond the window, below the minimap or into the price beside it. */
    const lost = () =>
      page.evaluate(() => {
        const map = document.querySelector("#minimap")?.getBoundingClientRect().left ?? 0;
        const seen = (parts: string) =>
          [...document.querySelectorAll<HTMLElement>(parts)].filter((one) => {
            return one.checkVisibility() && one.getBoundingClientRect().width > 0;
          });
        const ends = (one: Element) => one.getBoundingClientRect().right;
        const prices = seen("#quarters .to-build .costs > *");
        const later = (one: Element) =>
          prices.filter(
            (other) =>
              other.parentElement !== one.parentElement &&
              !!(one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING),
          );
        return [
          ...seen("#purse, #purse *").filter((one) => ends(one) > innerWidth),
          ...seen("#quarters :is(h2, p, button, .next)").filter((one) => ends(one) > map),
          ...prices.filter((one) =>
            later(one).some((other) => other.getBoundingClientRect().left < ends(one)),
          ),
        ].map((one) => one.textContent || one.className);
      });
    for (const [width, height] of [
      [1280, 720],
      [1093, 614],
      [911, 512],
    ] as const) {
      await page.setViewportSize({ width, height });
      for (let i = 0; i <= kinds.length; i++) {
        await expect.poll(lost, `${width}x${height}, ${i}`).toEqual([]);
        await groups.nth(i).click();
      }
      await page.screenshot({ path: info.outputPath(`small-${width}.png`) });
    }
    expect(problems).toEqual([]);
  });
}

test("points say whose they are, and whoever takes one earns more", async ({ page }, info) => {
  const problems = await openAt(page, "match-swarm", 1);
  await page.evaluate(() => window.rts?.camera({ x: 74, z: 206, distance: 70, heading: 0 }));
  const main = await rate(purse(page));
  const sign = signs(page);
  await expect(sign).toHaveCount(1);
  await expect(sign).toHaveAccessibleName(/^Fuel dump: Nobody’s, \+\d+ a minute$/);
  const more = Number(/\+(\d+)/.exec((await sign.getAttribute("aria-label")) ?? "")?.[1]);
  expect(more).toBeGreaterThan(0);

  // Its name is there for whoever points at it, and with H for all of them.
  const words = sign.getByText("Fuel dump");
  await expect(words).toBeHidden();
  const at = await placeOf(page, 74, 206);
  await page.mouse.move(at.x, at.y);
  await expect(words).toBeVisible();
  await expect(sign.getByText(`+${more} a minute`)).toBeVisible();
  await page.mouse.move(at.x, 40);
  await expect(words).toBeHidden();
  await page.keyboard.down("h");
  await expect(words).toBeVisible();
  await page.keyboard.up("h");
  await expect(words).toBeHidden();

  const [rifles = -1] = await units(page, "rifle_squad");
  await page.evaluate((unit) => {
    return window.rts?.command(0, { move: { units: [unit], to_cm: [7400, 20600] } });
  }, rifles);
  await expect
    .poll(async () => {
      await step(page, 1);
      return sign.getAttribute("aria-label");
    })
    .toMatch(/^Fuel dump: Ours in \d+ s$/);
  await expect(sign.getByText(/^Ours in \d+ s$/)).toBeVisible();
  await expect(sign).toHaveAttribute("data-taker", "ours");
  await page.screenshot({ path: info.outputPath("taking.png") });
  await step(page, 11);
  await expect(sign).toHaveAccessibleName(`Fuel dump: Ours, +${more} a minute`);
  await expect(sign).toHaveAttribute("data-owner", "ours");
  await expect(purse(page)).toContainText(`+${main + more} a minute`);
  expect(problems).toEqual([]);
});

test("whoever is about to lose a point hears of it, and C goes there", async ({ page }, info) => {
  const units = [
    { player: 0, kind: "rifle_squad", at: [74, 206] as const },
    { player: 1, kind: "carver_pack", at: [30, 160] as const },
  ];
  await withMore(page, "match-swarm", units, [], { led: false });
  // Without fog, because the test has to find the enemy.
  const problems = await openAt(page, "match-swarm", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 200, z: 230, distance: 60, heading: 0 }));
  const alerts = page.getByRole("region", { name: "Alerts" });
  await step(page, 11);
  await expect(alerts).toContainText(/Fuel dump is ours\+\d+ a minute/);
  const near = await page.evaluate(() => {
    const all = window.rts?.state().entities ?? [];
    const of = (owner: number) =>
      all.find((e) => e.owner === owner && Math.hypot((e.x ?? 0) - 74, (e.z ?? 0) - 163) < 60);
    return [of(0)?.unit ?? -1, of(1)?.unit ?? -1] as const;
  });
  await page.evaluate(async ([ours, theirs]) => {
    await window.rts?.command(0, { move: { units: [ours], to_cm: [12000, 24000] } });
    await window.rts?.command(1, { move: { units: [theirs], to_cm: [7400, 20600] } });
  }, near);
  const losing = alerts.getByText("Losing the Fuel dump");
  for (let second = 0; second < 40 && !(await losing.isVisible()); second++) await step(page, 1);
  await expect(alerts).toContainText(/Losing the Fuel dumpSend somebody/);
  await page.screenshot({ path: info.outputPath("losing.png") });
  await page.keyboard.press("c");
  await cameraStill(page);
  await expect(signs(page)).toHaveAttribute("data-taker", "theirs");
  expect(problems).toEqual([]);
});

test("a click on the enemy's base tears it down, for those who have something for it", async ({
  page,
}) => {
  const problems = await openAt(page, "match-swarm", 1, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 32, distance: 90, heading: 0 }));
  await cameraStill(page);
  const at = await page.evaluate(() => window.rts?.onPage(128, 26));
  const from = (unit: number) =>
    page.evaluate((unit) => {
      return window.rts?.state().entities.find((e) => e.unit === unit)?.z ?? 0;
    }, unit);
  for (const [kind, words] of [
    ["missile_team", "Tear it down. It shoots up to 60 m"],
    ["rifle_squad", "No effect on its walls"],
  ] as const) {
    const [unit = -1] = await units(page, kind);
    await page.evaluate((unit) => window.rts?.select([unit]), unit);
    await page.mouse.move((at?.x ?? 0) + 5, at?.y ?? 0);
    await page.mouse.move(at?.x ?? 0, at?.y ?? 0);
    await expect.poll(() => page.evaluate(() => window.rts?.sign()?.words)).toBe(words);
    const before = await from(unit);
    await page.mouse.click(at?.x ?? 0, at?.y ?? 0, { button: "right" });
    await step(page, 5);
    // North, where that base is.
    expect(await from(unit), kind).toBeLessThan(before - 5);
  }
  expect(problems).toEqual([]);
});

test("those sent to tear something down together stay together, until a second click", async ({
  page,
}) => {
  await withMore(page, "match-swarm", [
    { player: 0, kind: "missile_team", at: [118, 100] },
    { player: 0, kind: "heavy_vehicle", at: [138, 100] },
  ]);
  const problems = await openAt(page, "match-swarm", 1, { fog: false });
  const all = (
    await Promise.all(["missile_team", "heavy_vehicle"].map((kind) => units(page, kind)))
  )
    .flat()
    .sort((a, b) => a - b);
  await page.evaluate((all) => window.rts?.select(all), all);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 32, distance: 90, heading: 0 }));
  await cameraStill(page);
  const { x, y } = (await page.evaluate(() => window.rts?.onPage(128, 26))) ?? { x: 0, y: 0 };
  const sent = async () => {
    await step(page, 1);
    const replay = JSON.parse((await page.evaluate(() => window.rts?.replay())) ?? "{}");
    type Raze = { units: number[]; structure: number; together?: boolean };
    type Command = { player: number; action: { raze?: Raze } };
    const ours = (replay.commands as Command[]).filter(({ player }) => player === 0);
    return ours.flatMap(({ action: { raze } }) => (raze ? [raze] : []));
  };
  await page.mouse.click(x, y, { button: "right" });
  expect(await sent()).toMatchObject([{ units: all, together: true }]);
  await page.waitForTimeout(500);
  await page.mouse.dblclick(x, y, { button: "right" });
  const [, first, second] = await sent();
  expect(first).toMatchObject({ units: all, together: true });
  expect(second).toMatchObject({ units: all, structure: first?.structure });
  expect(second).not.toHaveProperty("together");
  expect(problems).toEqual([]);
});

test("those in front of a group say that they wait before they tear something down", async ({
  page,
}, info) => {
  const more = [
    { player: 0, kind: "rifle_squad", at: [122, 98] as const },
    { player: 0, kind: "missile_team", at: [132, 98] as const },
    { player: 0, kind: "heavy_vehicle", at: [128, 148] as const },
  ];
  await withMore(page, "match-swarm", more, [], { led: false });
  const problems = await openAt(page, "match-swarm", 1, { fog: false });
  // Those that were there from the beginning are further south.
  const all = await page.evaluate(() => {
    const north = (window.rts?.state().entities ?? []).filter((e) => (e.z ?? 0) < 160);
    return [...new Set(north.filter((e) => e.owner === 0).map((e) => e.unit ?? -1))];
  });
  expect(all).toHaveLength(3);
  await page.evaluate((all) => window.rts?.select(all), all);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 70, distance: 110, heading: 0 }));
  await click(page, 128, 26, "right");
  const says = page.locator("#selection .says");
  const cards = page.getByRole("region", { name: "Selected units" });
  await step(page, 1);
  await expect(cards.getByRole("button", { name: /^Tank: tearing down a building/ })).toBeVisible();
  const two = "2 of them wait for the others";
  const said = async () => (await says.textContent()) ?? "";
  for (let second = 0; second < 15 && (await said()) !== two; second++) await step(page, 1);
  await expect(says).toHaveText(two);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 108, distance: 62, heading: 0 }));
  await cameraStill(page);
  await page.screenshot({ path: info.outputPath("waits.png") });
  await page.evaluate((unit) => window.rts?.select([unit]), all[0] ?? -1);
  await expect(page.locator("#selection .doing")).toHaveText("Waiting for the others");
  await page.screenshot({ path: info.outputPath("one-waits.png") });
  await page.evaluate((all) => window.rts?.select(all), all);
  await expect(says).toHaveText(two);
  const closest = () =>
    page.evaluate((all) => {
      const ours = window.rts?.state().entities.filter((e) => all.includes(e.unit ?? -1)) ?? [];
      return Math.min(...ours.map((e) => e.z ?? 0));
    }, all);
  const line = await closest();
  for (let second = 0; second < 20 && (await said()) !== ""; second++) await step(page, 1);
  await expect(says).toHaveText("");
  await step(page, 1);
  expect(await closest()).toBeLessThan(line - 1);
  expect(problems).toEqual([]);
});

test("whoever does nothing loses, and hears how it went", async ({ page }, info) => {
  test.setTimeout(90_000);
  // Somebody is at a point, so that there is something to tell.
  await withMore(page, "match-swarm", [{ player: 0, kind: "rifle_squad", at: [74, 206] }]);
  const problems = await openAt(page, "match-swarm", 1);
  const card = page.getByRole("dialog");
  for (let minute = 0; minute < 15 && !(await card.isVisible()); minute++) await step(page, 60);
  await expect(card.getByRole("heading")).toHaveText("You lost");
  await expect(card).toContainText("Your command post has fallen");
  for (const name of ["Length", "Enemies killed", "Your losses", "Supplies never spent"])
    await expect(card).toContainText(name);
  const course = card.getByRole("img", {
    name: /^Points over time. You had up to [1-7], they had up to [1-7]\./,
  });
  await expect(course).toBeVisible();
  // What it tells is what the simulation has written down.
  const best = await page.evaluate(async () => {
    const report = await window.rts?.report();
    return report?.skirmish?.sides.find(({ player }) => player === 0)?.best;
  });
  expect(best?.killed).toBeGreaterThan(1);
  await expect(card).toContainText(`killed ${best?.killed} enemies`);
  await expect(card).toContainText(/You held the Fuel dump for \d+:\d\d/);

  // With the mouse on it, it says how it stood then.
  const tip = card.getByText(/^\d+:\d\d {2}You \d, they \d$/);
  await expect(tip).toBeHidden();
  const box = await course.boundingBox();
  if (!box) throw new Error("it is not on the page");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(tip).toBeVisible();
  await page.screenshot({ path: info.outputPath("lost.png") });
  await expect(card.getByRole("button", { name: /Play again/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toBeHidden();
  expect(problems).toEqual([]);
});
