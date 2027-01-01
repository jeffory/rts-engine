import { expect, type Locator, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";
import { quarters, withMore } from "./match.ts";

const card = (page: Page) => page.locator("#card");
const portraits = (page: Page) => page.locator("#selection .line button");
/** They stand in an order of their own. */
const rifles = (page: Page) => portraits(page).filter({ hasText: "Rifle" });
const order = (page: Page, name: string) => page.getByRole("button", { name });
const wave = (page: Page) => page.locator(".brings button");
/** Longer than the mouse has to rest, and than an open card is out of date. */
const RESTED = 700;

/** One unit of each kind that the player has, or of some kinds. */
const pick = (page: Page, ...wanted: string[]) =>
  page.evaluate(async (wanted) => {
    const ours = window.rts?.state().entities.filter((e) => e.owner === 0) ?? [];
    const kinds = wanted.length > 0 ? wanted : [...new Set(ours.map(({ kind }) => kind))];
    const units = kinds.map((kind) => ours.find((e) => e.kind === kind)?.unit ?? -1);
    window.rts?.select(units);
    await window.rts?.rendered();
    return units;
  }, wanted);

async function middle(part: Locator): Promise<[number, number]> {
  const box = await part.boundingBox();
  if (!box) throw new Error("it is not on the page");
  return [box.x + box.width / 2, box.y + box.height * 0.7];
}

/** Moves there as a hand does, and not in one jump. */
async function pointAt(page: Page, part: Locator): Promise<void> {
  const [x, y] = await middle(part);
  await page.mouse.move(x, y, { steps: 4 });
}

test("a card opens where the mouse rests, goes along with it, and closes when it leaves", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await pick(page, "engineer_squad", "heavy_vehicle");
  await expect(portraits(page)).toHaveCount(2);
  await pointAt(page, portraits(page).first());
  await page.waitForTimeout(150);
  await expect(card(page)).toHaveCount(0);
  await expect(card(page).locator("h3")).toHaveText("Engineer squad");
  await expect(card(page)).toContainText("Digs trenches");
  await expect(card(page).locator(".little")).toContainText("Soldiers");
  await expect(card(page).locator(".clicks")).toContainText("Shift-click leave it out");
  await expect(portraits(page).first()).toHaveAttribute("aria-describedby", "card");
  await page.screenshot({ path: info.outputPath("unit.png") });

  await pointAt(page, portraits(page).nth(1));
  await expect(card(page).locator("h3")).toHaveText("Tank", { timeout: 300 });
  await expect(card(page)).toContainText("Shoots further than it sees");
  await expect(card(page).locator(".sight")).toContainText("50 m");
  await expect(portraits(page).first()).not.toHaveAttribute("aria-describedby");

  await page.mouse.move(800, 300, { steps: 4 });
  await expect(card(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test("nobody who only clicks sees a card", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  const [engineers = -1] = await pick(page, "engineer_squad", "heavy_vehicle", "rifle_squad");
  await page.evaluate(() => {
    const seen = { cards: 0 };
    Object.assign(window, { seen });
    new MutationObserver(() => {
      if (document.getElementById("card")) seen.cards++;
    }).observe(document.querySelector(".cards") as Node, { childList: true });
  });
  const seen = () => page.evaluate(() => (window as unknown as { seen: { cards: number } }).seen);
  // Across all portraits on the way to a button.
  await pointAt(page, portraits(page).first());
  await pointAt(page, portraits(page).nth(2));
  await pointAt(page, order(page, "Stop"));
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(RESTED);
  await pointAt(page, portraits(page).first());
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator("#selection .single")).toBeVisible();
  expect(await page.evaluate(() => window.rts?.selected())).toEqual([engineers]);
  expect(await seen()).toEqual({ cards: 0 });
});

test("the key opens one at once, whichever it is, and every card names the right keys", async ({
  page,
}) => {
  const changed = { range: "Semicolon", dig: "KeyR", trench: "KeyU", fire: "KeyL" };
  await page.addInitScript((keys) => localStorage.setItem("keys", keys), JSON.stringify(changed));
  await openAt(page, "sandbox", 1);
  await pick(page, "engineer_squad", "heavy_vehicle");
  await pointAt(page, order(page, "Dig a trench"));
  await page.keyboard.down("KeyV");
  await page.waitForTimeout(100);
  await expect(card(page)).toHaveCount(0);
  await page.keyboard.up("KeyV");
  await page.keyboard.down("Semicolon");
  await expect(card(page).locator("h3")).toHaveText("UDig a trench", { timeout: 300 });
  await expect(card(page).locator(".about")).toContainText("R digs it");
  await expect(card(page).locator(".sketch")).toContainText("then R");
  await pointAt(page, order(page, "Fire at a place"));
  await expect(card(page).locator(".sketch")).toContainText("L, then click");
  // It has shown how far they shoot all the time.
  expect(await page.evaluate(() => window.rts?.ranges().now)).toBeGreaterThan(0);
  await page.mouse.move(800, 300);
  await page.keyboard.up("Semicolon");
  await expect(card(page)).toHaveCount(0);
});

test("the keyboard alone opens them too", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  await pick(page, "engineer_squad", "heavy_vehicle");
  await portraits(page).first().focus();
  await expect(card(page).locator("h3")).toHaveText("Engineer squad");
  await page.keyboard.press("Tab");
  await expect(card(page).locator("h3")).toHaveText("Tank");
  await page.keyboard.press("Tab");
  await expect(card(page).locator("h3")).toHaveText("Move");
  // Any other key closes it again.
  await page.keyboard.press("KeyH");
  await expect(card(page)).toHaveCount(0);

  // Somebody who is alone can be gone to.
  const [unit = -1] = await pick(page, "heavy_vehicle");
  await page.evaluate(() => window.rts?.camera({ x: 20, z: 20 }));
  await order(page, "Tank: go there").focus();
  await expect(card(page)).toContainText("Leads an attack");
  await page.keyboard.press("Enter");
  await expect(card(page)).toHaveCount(0);
  const away = () =>
    page.evaluate((unit) => {
      const { x = 0, z = 0 } = window.rts?.state().entities.find((e) => e.unit === unit) ?? {};
      const at = window.rts?.camera({}) ?? { x: 0, z: 0 };
      return Math.hypot(at.x - x, at.z - z);
    }, unit);
  await expect.poll(away).toBeLessThan(2);
});

test("whoever pauses to read can go on reading", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  await pick(page, "engineer_squad", "heavy_vehicle");
  await pointAt(page, portraits(page).first());
  await expect(card(page)).toHaveCount(1);
  const paused = page.locator(".paused");
  await expect(paused).toBeVisible();
  for (const [key, still] of [
    ["Space", false],
    ["+", false],
    ["Space", true],
  ] as const) {
    await page.keyboard.press(key);
    await expect(paused).toBeVisible({ visible: still });
    await expect(card(page), key).toHaveCount(1);
  }
  await page.keyboard.press("KeyX");
  await expect(card(page)).toHaveCount(0);
});

test("whoever uses the mouse for something else is left alone", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  await pick(page, "engineer_squad", "heavy_vehicle");
  const [x, y] = await middle(portraits(page).first());
  for (const [what, button] of [
    ["a box", "left"],
    ["an order that is drawn", "right"],
    ["the camera", "middle"],
  ] as const) {
    await page.mouse.move(800, 400);
    await page.mouse.down({ button });
    await page.mouse.move(x, y, { steps: 5 });
    await page.waitForTimeout(RESTED);
    await expect(card(page), what).toHaveCount(0);
    await page.mouse.move(800, 400, { steps: 5 });
    await page.mouse.up({ button });
    await pick(page, "engineer_squad", "heavy_vehicle");
  }

  // The second is a bunker, which is chosen first.
  for (const keys of [["KeyT"], ["KeyB", "KeyZ"], ["KeyZ"], ["KeyF"]]) {
    const key = keys.join();
    await page.mouse.move(800, 400);
    for (const one of keys) await page.keyboard.press(one);
    await page.mouse.move(x, y, { steps: 5 });
    await page.waitForTimeout(RESTED);
    await expect(card(page), key).toHaveCount(0);
    await page.keyboard.down("KeyV");
    await page.waitForTimeout(100);
    await expect(card(page), `${key} and V`).toHaveCount(0);
    await page.keyboard.up("KeyV");
    for (const _ of keys) await page.keyboard.press("Escape");
  }
  // With nobody selected the right button pulls the ground.
  await page.mouse.move(800, 400);
  await page.keyboard.press("Escape");
  await pick(page, "engineer_squad", "heavy_vehicle");
  await pointAt(page, portraits(page).first());
  await expect(card(page)).toHaveCount(1);
});

test("none opens or stays open behind the menu, the settings and the start screen", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await pick(page, "engineer_squad", "heavy_vehicle");
  const places = [await middle(portraits(page).first()), await middle(order(page, "Stop"))];
  /** Everything that opens a card in the battle. */
  const expectNone = async (where: string) => {
    for (const [x, y] of places) {
      await page.mouse.move(x, y, { steps: 4 });
      await page.waitForTimeout(RESTED);
      await expect(card(page), where).toHaveCount(0);
      await page.keyboard.down("KeyV");
      await page.waitForTimeout(150);
      await expect(card(page), `${where}, with V`).toHaveCount(0);
      await page.keyboard.up("KeyV");
    }
  };
  for (const [name, key] of [
    ["Settings", "KeyK"],
    ["Menu", undefined],
  ] as const) {
    const [x, y] = places[0] ?? [0, 0];
    await page.mouse.move(800, 300);
    await page.mouse.move(x, y, { steps: 4 });
    await expect(card(page)).toHaveCount(1);
    if (key) await page.keyboard.press(key);
    else await page.getByRole("button", { name }).click();
    await expect(page.locator("body")).toHaveAttribute("data-where", name.toLowerCase());
    await expect(card(page)).toHaveCount(0);
    await expectNone(name);
    await page.screenshot({ path: info.outputPath(`${name}.png`) });
    await page.keyboard.press("Escape");
    await expect(page.locator("body")).toHaveAttribute("data-where", "battle");
  }
  // Back in the battle everything is as before.
  await page.mouse.move(800, 300);
  await pointAt(page, portraits(page).first());
  await expect(card(page)).toHaveCount(1);

  await page.goto("/");
  await expect(page.getByRole("button", { name: "Begin" })).toBeVisible();
  await expectNone("start");
  expect(problems).toEqual([]);
});

test("the battlefield behind the large portrait can still be clicked", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  await pick(page, "engineer_squad");
  const [x, y] = await middle(page.locator(".stand .bust"));
  await page.mouse.move(x, y, { steps: 4 });
  await expect(card(page)).toContainText("Digs trenches");
  // Its name and its health are beside the portrait already.
  await expect(card(page).locator("h3")).toHaveCount(0);
  await page.mouse.click(x, y, { button: "right" });
  expect(await page.evaluate(() => window.rts?.pings())).toBe(1);
  await expect(card(page)).toHaveCount(0);
});

test("a portrait says what they do and how they are, and the browser says nothing", async ({
  page,
}) => {
  await openAt(page, "sandbox", 1);
  const [unit = -1] = await pick(page, "rifle_squad", "heavy_vehicle");
  await pointAt(page, rifles(page));
  await expect(card(page).locator(".now")).toHaveText("Waiting for orders, 8 of 8 soldiers, 100%");
  await page.evaluate(async (unit) => {
    await window.rts?.command(0, { move: { units: [unit], to_cm: [12_000, 20_000] } });
    await window.rts?.step(5);
  }, unit);
  await expect(card(page).locator(".now")).toHaveText("Moving, 8 of 8 soldiers, 100%");
  const titled = page.locator("#selection [title], .time [title]");
  await expect(titled).toHaveCount(0);
});

test("those who cannot do something are told who can", async ({ page }) => {
  await openAt(page, "sandbox", 1);
  await pick(page, "rifle_squad");
  await pointAt(page, order(page, "Build"));
  await expect(card(page).locator(".unable")).toHaveText("Only engineer squads can do this");
  await page.mouse.move(800, 300);
  await pick(page, "engineer_squad");
  await pointAt(page, order(page, "Build"));
  await expect(card(page)).toContainText("press where it should stand");
  await expect(card(page).locator(".unable")).toHaveCount(0);
});

test("the coming wave says which of the player's own units stop it", async ({ page }, info) => {
  const problems = await openAt(page, "hold-the-gap", 1);
  await expect(wave(page)).not.toHaveCount(0);
  await pointAt(page, wave(page).first());
  await expect(card(page).locator("h3")).toHaveText(/squad/);
  await expect(card(page).locator(".well dt")).toHaveText("Stopped by");
  await page.screenshot({ path: info.outputPath("wave.png") });
  const own = await page.evaluate(() => {
    const ours = window.rts?.state().entities.filter((e) => e.owner === 0) ?? [];
    return [...new Set(ours.map(({ kind }) => kind?.replaceAll("_", " ")))];
  });
  const named = await card(page).locator(".well .seen span").allTextContents();
  expect(named.length).toBeGreaterThan(0);
  for (const name of named) {
    const kind = name.toLowerCase().replace(/s$/, "").replace("scout car", "light vehicle");
    expect(own).toContain(kind.replace("gun team", "gun squad"));
  }
  expect(problems).toEqual([]);
});

test("a card and the whole list of groups can be read next to each other", async ({
  page,
}, info) => {
  // Here they come closest.
  await page.setViewportSize({ width: 911, height: 512 });
  await openAt(page, "hold-the-gap", 1);
  await pick(page);
  for (const group of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await page.keyboard.press(`Shift+Digit${group}`);
  const list = page.locator(".ladder");
  await pointAt(page, portraits(page).first());
  await expect(card(page)).toHaveCount(1);
  // A tap of Ctrl is about the list and leaves the card alone, and the other way round.
  await page.keyboard.press("Control");
  await expect(list).toHaveClass(/\bopen\b/);
  await expect(card(page)).toHaveCount(1);
  await page.waitForTimeout(400);
  await page.screenshot({ path: info.outputPath("groups.png") });
  const [groups, ...words] = await Promise.all(
    [list, card(page).locator(".text"), ...(await card(page).locator(".metres p").all())].map(
      (part) => part.boundingBox(),
    ),
  );
  expect(words.length).toBeGreaterThan(1);
  for (const box of words) {
    const apart =
      (box?.x ?? 0) >= (groups?.x ?? 0) + (groups?.width ?? 0) ||
      (box?.y ?? 0) >= (groups?.y ?? 0) + (groups?.height ?? 0);
    expect(apart).toBe(true);
  }
  // The mouse that opens one of them is not on the other.
  await page.keyboard.press("Control");
  await expect(list).not.toHaveClass(/\bopen\b/);
  const number = await list.locator(".rung:visible b").first().boundingBox();
  await page.mouse.move((number?.x ?? 0) + 3, (number?.y ?? 0) + 5, { steps: 6 });
  await expect(list).toHaveClass(/\bopen\b/);
  await expect(card(page)).toHaveCount(0);
});

test("without the fade for those who do not want things to move", async ({ page }) => {
  const fades = async () => {
    await page.keyboard.up("KeyV");
    await page.mouse.move(800, 300);
    await expect(card(page)).toHaveCount(0);
    await pointAt(page, portraits(page).first());
    await page.keyboard.down("KeyV");
    await expect(card(page)).toHaveCount(1);
    return card(page).evaluate((card) => getComputedStyle(card).animationName);
  };
  await openAt(page, "sandbox", 1);
  await pick(page, "engineer_squad", "heavy_vehicle");
  expect(await fades()).toBe("appear");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await fades()).toBe("none");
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

/** What the open card covers, and what of it cannot be read. */
const covered = (page: Page) =>
  page.evaluate(() => {
    const card = document.getElementById("card");
    if (!card) return ["there is none"];
    const found: string[] = [];
    const shown = (selector: string, within: ParentNode) =>
      [...within.querySelectorAll<HTMLElement>(selector)].filter((part) => {
        const { width, height } = part.getBoundingClientRect();
        return part.checkVisibility() && width > 0 && height > 0;
      });
    const own = shown("h3, p, dt, dd > *, .metres, .sketch", card);
    const others = shown(
      "#alerts, #minimap, #purse, .corner button, .sandbox label, .rung, .post, .time .wave b, .time .soon p, .time .soon b, .paused, #selection .bust, #selection .facts > *, #selection .order, #selection .says:not(:empty), #selection .above > :not(:empty), #quarters .stand, #quarters .to-build, #quarters .build-group",
      document,
    );
    for (const part of own) {
      const box = part.getBoundingClientRect();
      const called = part.textContent || part.className;
      if (box.left < 0 || box.top < 0 || box.right > innerWidth || box.bottom > innerHeight) {
        found.push(`${called} is outside`);
      }
      if (Number.parseFloat(getComputedStyle(part).fontSize) < 12) found.push(`${called} is small`);
      for (const other of others) {
        const there = other.getBoundingClientRect();
        const across = Math.min(box.right, there.right) - Math.max(box.left, there.left);
        const down = Math.min(box.bottom, there.bottom) - Math.max(box.top, there.top);
        if (across > 1 && down > 1) {
          found.push(`${called} is over ${other.id || other.textContent || other.className}`);
        }
      }
    }
    for (const [i, one] of own.entries()) {
      for (const other of own.slice(i + 1)) {
        if (one.contains(other) || other.contains(one)) continue;
        const [a, b] = [one.getBoundingClientRect(), other.getBoundingClientRect()];
        const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (across > 1 && down > 4) found.push(`${one.textContent} is over ${other.textContent}`);
      }
    }
    return found;
  });

for (const scenario of ["hold-the-gap", "sandbox"]) {
  test(`a card in ${scenario} covers nothing that is needed, at any size`, async ({
    page,
  }, info) => {
    test.slow();
    await openAt(page, scenario, 1);
    await pick(page);
    for (const group of [1, 2, 3, 4, 5, 6, 7, 8, 9])
      await page.keyboard.press(`Shift+Digit${group}`);
    // As much room as the longest list of alerts takes, all the time.
    await page.addStyleTag({ content: "#dev { display: none }" });
    await page.evaluate(() => {
      const alerts = document.querySelector("#alerts") as HTMLElement;
      const room = Object.assign(document.createElement("div"), { className: "test-alerts" });
      room.style.height = "14rem";
      alerts.append(room);
    });
    await page.keyboard.down("KeyV");
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      const kinds = await page.evaluate(() => {
        const ours = window.rts?.state().entities.filter((e) => e.owner === 0) ?? [];
        return [...new Set(ours.map(({ kind }) => kind ?? ""))];
      });
      for (const some of [kinds, ...kinds.map((kind) => [kind])]) {
        await page.mouse.move(width / 2, height / 2);
        await pick(page, ...some);
        await page.waitForTimeout(200);
        const parts = page.locator(
          "#selection .line button, #selection .stand .bust, #selection .order:not(.away), .brings button",
        );
        const count = await parts.evaluateAll(
          (all) => all.filter((one) => one.checkVisibility()).length,
        );
        const visible = parts.filter({ visible: true });
        for (let i = 0; i < count; i++) {
          // The orders are the same for everybody.
          if (some.length === 1 && i > 0) break;
          await pointAt(page, visible.nth(i));
          await expect.poll(() => covered(page), `${width}x${height}, ${some}, ${i}`).toEqual([]);
        }
      }
      if (width === 911) await page.screenshot({ path: info.outputPath("small.png") });
    }
  });
}

/** Whoever plays, and what stands besides the main building. */
const BASES = [
  ["match-swarm", "match-swarm", ["barracks", "motor_pool", "tank_works", "drone_hangar"]],
  ["match-regulars", "match-regulars", ["nest", "larder"]],
  ["match-swarm:guild,swarm", "match-swarm", ["shift_house", "conversion_yard", "crusher"]],
] as const;

for (const [match, file, built] of BASES) {
  test(`the card of somebody who is trained in ${match} covers nothing that is needed`, async ({
    page,
  }, info) => {
    test.slow();
    // To both sides of the main building, and behind one of those.
    const places = [
      [96, 230],
      [160, 230],
      [192, 230],
      [64, 230],
    ] as const;
    const base = built.map((kind, i) => ({ player: 0, kind, at: places[i] ?? places[0] }));
    await withMore(page, file, [], base);
    await openAt(page, match, 1);
    await page.addStyleTag({ content: "#dev { display: none }" });
    await page.evaluate(() => window.rts?.select([]));
    await page.keyboard.press("Tab");
    await expect(quarters(page)).toBeVisible();
    await page.keyboard.down("KeyV");
    const groups = quarters(page).locator(".build-group");
    await expect(groups).toHaveCount(1 + built.length);
    const seen = new Set<string>();
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      for (let group = 0; group < 1 + built.length; group++) {
        await groups.nth(group).click();
        const offers = quarters(page).locator(".to-build");
        for (let i = 0; i < (await offers.count()); i++) {
          await page.mouse.move(width / 2, height / 3);
          await expect(card(page)).toHaveCount(0);
          await pointAt(page, offers.nth(i));
          const what = `${width}x${height}, ${group}, ${i}`;
          await expect.poll(() => covered(page), what).toEqual([]);
          seen.add((await card(page).locator("h3").textContent()) ?? "");
        }
      }
      if (width === 911) await page.screenshot({ path: info.outputPath("trained.png") });
    }
    expect(seen.size).toBeGreaterThan(2);
  });
}

test("a wave of four kinds has room for all of them, and for their cards", async ({
  page,
}, info) => {
  test.slow();
  // Right after the wave before it, when it is furthest to the right.
  await openAt(page, "gap-held", 10_620);
  await page.addStyleTag({ content: "#dev { display: none }" });
  await expect(wave(page)).toHaveCount(4);
  await page.keyboard.down("KeyV");
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    for (let i = 0; i < 4; i++) {
      await pointAt(page, wave(page).nth(i));
      await expect.poll(() => covered(page), `${width}x${height}, ${i}`).toEqual([]);
      // The most that any card names: all but the rifle squads stop a scout car.
      if (i === 3) await expect(card(page).locator(".well .seen")).toHaveCount(5);
      const places = await wave(page).evaluateAll((all) =>
        all.map((one) => one.getBoundingClientRect()).map(({ left, right }) => [left, right]),
      );
      for (const [left = -1, right = Number.POSITIVE_INFINITY] of places) {
        expect(left).toBeGreaterThan(0);
        expect(right).toBeLessThan(width);
      }
    }
    if (width === 1920 || width === 911) {
      await page.screenshot({ path: info.outputPath(`wave-${width}.png`) });
    }
  }
});
