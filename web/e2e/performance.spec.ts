/**
 * Frame timing at 1080p on the real GPU. Each result is compared with an empty
 * page measured moments before, so a busy machine is reported as that and not
 * as a fault in the game.
 */

import { cpus } from "node:os";
import { expect, type Page, test } from "@playwright/test";
import { openAt, season } from "./battle.ts";

/** One and a half refreshes at 60 Hz. Later than this, a frame was dropped. */
const LATE_MS = 25;
/** One refresh. With more work than this, a frame is not ready for the next one. */
const REFRESH_MS = 1000 / 60;
const FIRST_SHELL = 40;
const LAST_SHELL = 89;

const EMPTY_PAGE = `<canvas style="position:fixed;inset:0;width:100%;height:100%"></canvas><script>
  const gl = document.querySelector("canvas").getContext("webgl2");
  let n = 0;
  (function frame() {
    gl.clearColor((n++ % 60) / 60, 0.3, 0.3, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    requestAnimationFrame(frame);
  })();
</script>`;

interface Gaps {
  frames: number;
  late: number;
  /** Between the beginnings of two frames. */
  longest: number;
  /** The most work in one frame. */
  work: number;
  /**
   * The most cores of this computer that were busy at once. The game needs two to
   * four. With far more, something else ran beside it, and every frame takes longer.
   */
  cores: number;
  /**
   * The slowest that the busy cores were in any quarter of a second, in MHz. A laptop
   * that is too hot goes down to a few hundred, and everything takes several times as long.
   */
  clock: number;
}

/** When a frame began, and when everything that runs in it was done. */
interface Frame {
  due: number;
  began: number;
  done: number;
}

declare global {
  interface Window {
    /** Every frame since the page was opened. */
    timed?: Frame[];
  }
}

/** Notes each frame of a page, by the clock and around whatever runs in it. */
function noteFrames(): void {
  const frames: Frame[] = [];
  window.timed = frames;
  const ask = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (run) =>
    ask((due) => {
      // All that runs in one frame is told the same time.
      let frame = frames.at(-1);
      if (frame?.due !== due) {
        const now = performance.now();
        frame = { due, began: now, done: now };
        frames.push(frame);
      }
      run(due);
      frame.done = performance.now();
    });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(noteFrames);
  // The empty page is written into the one that is open already.
  await page.evaluate(noteFrames);
});

/**
 * How evenly the frames come, by the clock. The time passed to the callback is
 * no use here: it is when the frame was due, and hides stalls of up to two
 * frames. Neither is the time at which a callback of our own runs: the work of
 * the page comes before it, so one frame with more work than the last looks late.
 */
async function frameGaps(page: Page, ms: number): Promise<Gaps> {
  const watched = watchCores();
  const gaps = await page.evaluate(
    async ([ms, lateMs, refreshMs]) => {
      const end = performance.now() + ms;
      const first = window.timed?.length ?? 0;
      await new Promise<void>((done) => {
        const frame = () => {
          if (performance.now() < end) requestAnimationFrame(frame);
          else done();
        };
        requestAnimationFrame(frame);
      });
      const frames = window.timed?.slice(first) ?? [];
      const gaps = frames.slice(1).map((frame, i) => frame.began - (frames[i]?.began ?? 0));
      const work = frames.map((frame) => frame.done - frame.began);
      return {
        frames: gaps.length,
        late: gaps.filter((gap, i) => gap > lateMs || (work[i] ?? 0) > refreshMs).length,
        longest: Math.round(Math.max(...gaps)),
        work: Math.round(Math.max(...work)),
      };
    },
    [ms, LATE_MS, REFRESH_MS] as const,
  );
  return { ...gaps, ...watched() };
}

/** Looks at all cores four times a second, until it is asked for the most that were busy, and how slow they were. */
function watchCores(): () => Pick<Gaps, "cores" | "clock"> {
  const spent = () =>
    cpus().map(({ speed, times: { user, nice, sys, irq } }) => ({
      speed,
      time: user + nice + sys + irq,
    }));
  let [before, then, cores, clock] = [spent(), performance.now(), 0, Number.POSITIVE_INFINITY];
  const look = () => {
    const [now, at] = [spent(), performance.now()];
    const parts = now.map(({ time }, i) => (time - (before[i]?.time ?? time)) / (at - then));
    const busy = parts.reduce((sum, part) => sum + part, 0);
    cores = Math.max(cores, busy);
    // What a core does that is hardly used does not matter, so each counts by its work.
    const speeds = parts.reduce((sum, part, i) => sum + part * (now[i]?.speed ?? 0), 0);
    if (busy > 0.5) clock = Math.min(clock, speeds / busy);
    [before, then] = [now, at];
  };
  const timer = setInterval(look, 250);
  return () => {
    clearInterval(timer);
    return { cores: Math.round(cores), clock: Number.isFinite(clock) ? Math.round(clock) : 0 };
  };
}

/** How many are alive on both sides, also those whom the page does not know of. */
function alive(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const { players } = (await window.rts?.report()) ?? { players: [] };
    return players.reduce((sum, { started, lost }) => sum + started - lost, 0);
  });
}

async function expectQuietMachine(page: Page): Promise<void> {
  await page.setContent(EMPTY_PAGE);
  await page.waitForTimeout(500);
  const gaps = await frameGaps(page, 2000);
  if (gaps.late > 0 || gaps.frames < 110) {
    throw new Error(`An empty page already drops frames, so nothing can be measured: \
${JSON.stringify(gaps)}. Close whatever else is using the GPU and run this again.`);
  }
}

test("the timing itself notices a 30 ms stall", async ({ page }) => {
  await expectQuietMachine(page);
  await page.evaluate(() => {
    setTimeout(() => {
      const until = performance.now() + 30;
      while (performance.now() < until);
    }, 500);
  });
  expect((await frameGaps(page, 1000)).late).toBeGreaterThan(0);
});

for (const [ms, name, late] of [
  [15, "takes a frame with more work than the last for what it is", 0],
  [20, "notices work that does not fit into a frame", 3],
] as const) {
  test(`the timing itself ${name}`, async ({ page }) => {
    await expectQuietMachine(page);
    await page.evaluate((ms) => {
      let n = 0;
      const work = () => {
        requestAnimationFrame(work);
        const until = performance.now() + (++n % 30 === 0 ? ms : 5);
        while (performance.now() < until);
      };
      requestAnimationFrame(work);
    }, ms);
    const gaps = await frameGaps(page, 2000);
    if (late === 0) expect(gaps.late).toBe(0);
    else expect(gaps.late).toBeGreaterThanOrEqual(late);
  });
}

test("50 craters in quick succession drop no frames", async ({ page }, info) => {
  await expectQuietMachine(page);
  await openAt(page, "shelling", 0);
  await page.evaluate(() => window.rts?.camera({ x: 125, z: 165, distance: 70 }));
  await page.waitForTimeout(1000);
  const calm = await frameGaps(page, 2000);

  await page.evaluate(() => window.rts?.resume());
  const from = await page.evaluate(() => window.rts?.state().tick ?? 0);
  const shelled = await frameGaps(page, 5000);
  const to = await page.evaluate(() => window.rts?.state().tick ?? 0);
  info.annotations.push({ type: "frames", description: JSON.stringify({ calm, shelled }) });
  console.log("frames", JSON.stringify({ calm, shelled }));

  expect(from).toBeLessThan(FIRST_SHELL);
  expect(to).toBeGreaterThan(LAST_SHELL);
  expect(calm.late).toBe(0);
  expect(shelled.late).toBe(0);
  expect(shelled.frames).toBeGreaterThan(290);
});

test("400 units pushing through the gap drop no frames", async ({ page }) => {
  await expectQuietMachine(page);
  await openAt(page, "passing", 700);
  await page.evaluate(() => {
    const units = window.rts?.state().entities.map((e) => e.unit ?? 0) ?? [];
    window.rts?.select([...new Set(units)]);
    window.rts?.show("routes", true);
    window.rts?.camera({ x: 128, z: 104, distance: 90 });
  });
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.rts?.resume());
  const moving = await frameGaps(page, 5000);
  const { ticks, tickMs } = await page.evaluate(() => {
    const state = window.rts?.state();
    return { ticks: (state?.tick ?? 0) - 700, tickMs: state?.tickMs };
  });
  console.log("400 units", JSON.stringify({ moving, ticks, tickMs }));
  expect(ticks).toBeGreaterThan(90);
  expect(moving.late).toBe(0);
  expect(moving.frames).toBeGreaterThan(290);
});

test("the ranges of 400 units on the move drop no frames, from the first press on", async ({
  page,
}) => {
  await expectQuietMachine(page);
  await openAt(page, "passing", 700);
  await page.evaluate(() => {
    const units = window.rts?.state().entities.map((e) => e.unit ?? 0) ?? [];
    window.rts?.select([...new Set(units)]);
    window.rts?.camera({ x: 128, z: 104, distance: 90 });
  });
  // Nobody walks past here. With an enemy under the mouse F would attack, and nobody would go there.
  await page.mouse.move(720, 320);
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.rts?.resume());
  const shown = frameGaps(page, 6000);
  await page.waitForTimeout(500);
  await page.keyboard.down("v");
  await page.waitForTimeout(2500);
  const now = await page.evaluate(() => window.rts?.ranges());
  await page.keyboard.up("v");
  await page.keyboard.press("f");
  await page.waitForTimeout(1500);
  const aimed = await page.evaluate(() => window.rts?.ranges());
  const own = await page.evaluate(
    () => window.rts?.state().entities.filter((e) => e.owner === 0).length ?? 0,
  );
  const gaps = await shown;
  console.log("ranges", JSON.stringify({ gaps, now, aimed }));
  expect(now?.onGround).toBe(true);
  expect(now?.now).toBeGreaterThan(350);
  // Everybody who would obey, and those are half of them.
  expect(own).toBeGreaterThan(150);
  expect(aimed?.next).toBe(own);
  expect(gaps.late).toBe(0);
  expect(gaps.frames).toBeGreaterThan(348);
});

// Each begins as late as there are still a twentieth more people than it needs.
for (const [scenario, from, met, how] of [
  ["big-battle-seen", 330, 330, "without fog"],
  // Most enemies come into sight only then.
  ["big-battle", 580, 280, "in fog"],
  // Beside each bar there are stripes then.
  ["big-battle-seen", 330, 330, "where all are veterans"],
  ["big-battle-obstacles", 330, 330, "over all that both sides may lay"],
] as const) {
  test(`a battle of 400 drops no frames while shells tear up the ground, ${how}`, async ({
    page,
  }) => {
    await expectQuietMachine(page);
    if (how === "where all are veterans") await season(page, "big-battle", 130);
    await openAt(page, scenario, from);
    await page.evaluate(() => {
      const units = window.rts?.state().entities.map((e) => e.unit ?? 0) ?? [];
      window.rts?.select([...new Set(units)]);
      window.rts?.camera({ x: 130, z: 128, distance: 105 });
    });
    // The cover preview follows the cursor all the while.
    await page.mouse.move(960, 700);
    await page.waitForTimeout(1000);
    const before = await page.evaluate(() => window.rts?.state().entities.length ?? 0);
    const striped = await page.evaluate(
      () => window.rts?.bars().filter(({ level }) => level > 1).length ?? 0,
    );
    const programs = () => page.evaluate(() => window.rts?.cost().programs);
    const compiled = await programs();
    await page.evaluate(() => window.rts?.resume());
    const fighting = await frameGaps(page, 12_000);
    const { after, tickMs, lookMs, tick } = await page.evaluate(() => {
      const { entities, tickMs, lookMs, tick } = window.rts?.state() ?? { entities: [], tick: 0 };
      return { after: entities.length, tickMs, lookMs, tick };
    });
    console.log("battle", how, JSON.stringify({ fighting, before, after, tick, tickMs, lookMs }));
    expect(before).toBeGreaterThan(met);
    if (how === "where all are veterans") expect(striped).toBeGreaterThan(60);
    else expect(striped).toBe(0);
    // In the fog others come into sight meanwhile.
    if (how !== "in fog") expect(before - after).toBeGreaterThan(10);
    expect(tick - from).toBeGreaterThan(220);
    expect(fighting.late).toBe(0);
    expect(fighting.frames).toBeGreaterThan(696);
    expect(await programs(), "a shader was compiled in the battle").toBe(compiled);
  });
}

for (const [how, camera] of [
  ["over the battle", { x: 130, z: 128, distance: 105 }],
  ["when it fills the picture", { x: 128, z: 128, distance: 42 }],
] as const) {
  test(`smoke of everybody at once drops no frames, ${how}`, async ({ page }) => {
    await expectQuietMachine(page);
    await openAt(page, "big-battle-seen", 420);
    const { hands, mortars } = await page.evaluate((camera) => {
      const { entities } = window.rts?.state() ?? { entities: [] };
      const of = (name: string) => [
        ...new Set(entities.filter(({ kind }) => kind === name).map(({ unit }) => unit ?? 0)),
      ];
      window.rts?.select(of("rifle_squad"));
      window.rts?.camera(camera);
      return { hands: of("rifle_squad"), mortars: of("mortar_squad") };
    }, camera);
    await page.mouse.move(960, 700);
    await page.waitForTimeout(1000);
    const programs = () => page.evaluate(() => window.rts?.cost().programs);
    const compiled = await programs();
    await page.evaluate(() => window.rts?.resume());
    const shown = frameGaps(page, 12_000);
    await page.waitForTimeout(500);
    // The tool is in use as well, and shows a place that moves.
    await page.keyboard.press("r");
    const laid = page.evaluate(
      async ({ hands, mortars, x, z }) => {
        const { entities } = window.rts?.state() ?? { entities: [] };
        const own = (unit: number) => entities.find((it) => it.unit === unit);
        const lay = (unit: number, at: readonly [number, number]) =>
          window.rts?.command(own(unit)?.owner ?? 0, {
            smoke: { units: [unit], at_cm: [Math.round(at[0] * 100), Math.round(at[1] * 100)] },
          });
        // In rows over the middle of the picture. Whoever is too far away puts it nearby.
        await Promise.all([
          ...mortars.map((unit, i) => lay(unit, [x - 16 + 11 * (i % 4), z - 8 + 12 * (i >> 2)])),
          ...hands.map((unit) => {
            const { x: ux = 0, z: uz = 0 } = own(unit) ?? {};
            const far = Math.hypot(x - ux, z - uz) || 1;
            const part = Math.min(1, 24 / far);
            return lay(unit, [ux + (x - ux) * part, uz + (z - uz) * part]);
          }),
        ]);
      },
      { hands, mortars, ...camera },
    );
    for (let i = 0; i < 20; i++) await page.mouse.move(700 + 25 * i, 700 - 12 * i);
    await laid;
    const gaps = await shown;
    const { clouds, white, tick } = await page.evaluate(() => {
      const drawn = window.rts?.smoke().drawn ?? [];
      let white = 0;
      for (let y = 0; y < 27; y++) {
        for (let x = 0; x < 48; x++) {
          const at = window.rts?.groundAt((x + 0.5) * 40, (y + 0.5) * 40);
          if (at && drawn.some((it) => Math.hypot(it.x - at.x, it.z - at.z) < it.radius)) white++;
        }
      }
      return { clouds: drawn.length, white: white / (27 * 48), tick: window.rts?.state().tick };
    });
    console.log("smoke", how, JSON.stringify({ gaps, clouds, white, tick }));
    expect(clouds).toBeGreaterThan(20);
    if (camera.distance < 60) expect(white).toBeGreaterThan(0.6);
    expect(gaps.late).toBe(0);
    expect(gaps.frames).toBeGreaterThan(696);
    expect(await programs(), "a shader was compiled in the battle").toBe(compiled);
  });
}

test("cards that open and change drop no frames, with 400 in battle", async ({ page }) => {
  await expectQuietMachine(page);
  await openAt(page, "big-battle", 300);
  await page.evaluate(() => {
    const own = window.rts?.state().entities.filter(({ owner }) => owner === 0) ?? [];
    window.rts?.select([...new Set(own.map(({ unit }) => unit ?? 0))]);
    window.rts?.camera({ x: 128, z: 128, distance: 90 });
    const counted = { cards: 0 };
    Object.assign(window, { counted });
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes) counted.cards += addedNodes.length;
    }).observe(document.querySelector(".cards") as Node, { childList: true });
  });
  await page.waitForTimeout(1000);
  const places = await page
    .locator("#selection .line button")
    .evaluateAll((all) =>
      all.map((one) => one.getBoundingClientRect()).map(({ x, y }) => [x + 30, y + 40] as const),
    );
  expect(places.length).toBeGreaterThan(3);
  await page.evaluate(() => window.rts?.resume());
  const shown = frameGaps(page, 6000);
  for (let i = 0; i < 9; i++) {
    const [x, y] = places[i % places.length] ?? [0, 0];
    await page.mouse.move(x, y, { steps: 3 });
    await page.waitForTimeout(500);
  }
  const gaps = await shown;
  const cards = await page.evaluate(
    () => (window as unknown as { counted: { cards: number } }).counted.cards,
  );
  console.log("cards", JSON.stringify({ gaps, cards }));
  expect(cards).toBeGreaterThan(8);
  expect(gaps.late).toBe(0);
  expect(gaps.frames).toBeGreaterThan(348);
});

test("three bunkers that are cleared at once in a battle of 400 drop no frames", async ({
  page,
}) => {
  await expectQuietMachine(page);
  await openAt(page, "big-battle-cleared", 440);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 190, distance: 105 }));
  await page.waitForTimeout(1000);
  const looked = () => page.evaluate(() => window.rts?.indoors());
  expect(await looked()).toEqual({ open: [], furnished: 0, grenades: 0 });
  await page.evaluate(() => window.rts?.resume());
  const shown = frameGaps(page, 11_000);
  // The first time since the page was opened that anybody throws one, or looks into a room.
  await expect.poll(async () => (await looked())?.grenades).toBeGreaterThan(0);
  // All three are open for less than two seconds.
  await expect
    .poll(looked, { timeout: 9000, intervals: [100] })
    .toMatchObject({ open: [0, 1, 2], furnished: 3 });
  await expect.poll(async () => (await looked())?.open, { timeout: 9000 }).toEqual([]);
  const gaps = await shown;
  const { tick, entities } = await page.evaluate(() => {
    const { tick, entities } = window.rts?.state() ?? { tick: 0, entities: [] };
    return { tick, entities: entities.length };
  });
  console.log("cleared", JSON.stringify({ gaps, tick, entities }));
  expect(gaps.late).toBe(0);
  expect(gaps.frames).toBeGreaterThan(638);
});

test("the fog drops no frames when it comes, and when enemies are lost in it", async ({ page }) => {
  await expectQuietMachine(page);
  await openAt(page, "scouting", 160);
  const fog = (on: boolean) => page.evaluate((on) => window.rts?.command(0, { fog: { on } }), on);
  await fog(false);
  await page.evaluate(() => window.rts?.step());
  await page.evaluate(() => window.rts?.rendered());
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 92, distance: 110 }));
  await page.waitForTimeout(1000);
  await page.evaluate(() => window.rts?.resume());
  const shown = frameGaps(page, 9000);
  await page.waitForTimeout(700);
  // The first time since the page was opened.
  await fog(true);
  // The scout car drives back meanwhile.
  await expect.poll(() => page.evaluate(() => window.rts?.marks().length)).toBeGreaterThan(0);
  const gaps = await shown;
  const lookMs = await page.evaluate(() => window.rts?.state().lookMs);
  console.log("fog", JSON.stringify({ gaps, lookMs }));
  expect(gaps.late).toBe(0);
  expect(gaps.frames).toBeGreaterThan(522);
});

test("four squads digging drop no frames", async ({ page }) => {
  await expectQuietMachine(page);
  await openAt(page, "digging", 60);
  await page.evaluate(() => {
    const units = window.rts?.state().entities.map((e) => e.unit ?? 0) ?? [];
    window.rts?.select([...new Set(units)]);
    window.rts?.camera({ x: 80, z: 126, distance: 70 });
  });
  await page.waitForTimeout(1000);
  /** Metres still to go down, over all sections of the trench. */
  const left = () =>
    page.evaluate(() => {
      const sections = window.rts?.trenches().flatMap((plan) => plan.sections) ?? [];
      return sections.reduce((sum, section) => sum + section.left, 0);
    });
  const before = await left();
  await page.evaluate(() => window.rts?.resume());
  const digging = await frameGaps(page, 8000);
  const tickMs = await page.evaluate(() => window.rts?.state().tickMs);
  const dug = Math.round(before - (await left()));
  console.log("digging", JSON.stringify({ digging, tickMs, dug }));
  expect(dug).toBeGreaterThan(20);
  expect(digging.late).toBe(0);
  expect(digging.frames).toBeGreaterThan(464);
});

test("a crater is on screen soon after the shell lands", async ({ page }) => {
  await openAt(page, "sandbox", 0);
  const delays = await page.evaluate(async () => {
    const rts = window.rts;
    if (!rts) throw new Error("no debug API");
    const delays: number[] = [];
    for (let i = 0; i < 12; i++) {
      const at_cm: [number, number] = [10000 + i * 400, 17500];
      await rts.command(0, { explode: { at_cm, radius_cm: 520, depth_cm: 200 } });
      const start = performance.now();
      await rts.step(1);
      await rts.rendered();
      delays.push(Math.round(performance.now() - start));
    }
    return delays.sort((a, b) => a - b);
  });
  console.log("crater delays in ms", JSON.stringify(delays));
  expect(delays.at(-1)).toBeLessThan(200);
});

test("shelling again and again does not pile up geometry", async ({ page }) => {
  await openAt(page, "shelling", 0);
  // Only what has been in view is counted, so the camera must have come to rest.
  await page.evaluate(() => window.rts?.camera({ x: 125, z: 165, distance: 118 }));
  await page.waitForTimeout(1500);
  const counts = await page.evaluate(async () => {
    const rts = window.rts;
    if (!rts) throw new Error("no debug API");
    const counts: number[] = [];
    for (let round = 0; round < 4; round++) {
      await rts.load("shelling");
      await rts.step(100);
      await rts.rendered();
      counts.push(rts.cost().geometries);
    }
    return counts;
  });
  console.log("geometries after each round", JSON.stringify(counts));
  expect(counts[3]).toBeLessThanOrEqual(counts[1] ?? 0);
});

test("the last wave of the playable battle drops no frames", async ({ page }) => {
  await expectQuietMachine(page);
  await openAt(page, "gap-held", 12_600);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 118, distance: 90 }));
  await page.waitForTimeout(1000);
  const before = await alive(page);
  await page.evaluate(() => window.rts?.resume());
  const fighting = await frameGaps(page, 10_000);
  const after = await alive(page);
  console.log("last wave", JSON.stringify({ fighting, before, after }));
  expect(before).toBeGreaterThan(80);
  expect(after).toBeLessThan(before);
  expect(fighting.late).toBe(0);
  expect(fighting.frames).toBeGreaterThan(580);
});

/** Of a kind for a player, in a row across the map. */
const row = (player: number, kind: string, count: number, z: number, x = 3000, apart = 2300) =>
  Array.from({ length: count }, (_, i) => ({ player, kind, at_cm: [x + apart * i, z] }));
/** As many people as each side may have. */
const CROWD = [
  row(0, "rifle_squad", 8, 19_000),
  row(0, "machine_gun_squad", 8, 17_500),
  row(0, "mortar_squad", 4, 20_500),
  row(0, "light_vehicle", 9, 16_600),
  row(0, "heavy_vehicle", 5, 15_600),
  row(1, "carver_pack", 9, 5200),
  row(1, "carver_pack", 6, 6100, 3700),
  row(1, "brood_carrier", 6, 3500),
].flat();

test("a late battle of a match drops no frames, with more than a hundred dead on the ground", async ({
  page,
}) => {
  await expectQuietMachine(page);
  await page.route("**/scenarios/match-swarm.json*", async (route) => {
    const response = await route.fetch();
    // It comes as a line of code that holds the text.
    const body = (await response.text())
      .replace('\\"units\\": []', JSON.stringify(`"units": ${JSON.stringify(CROWD)}`).slice(1, -1))
      .replace('\\"side\\": \\"regulars\\"', '\\"side\\": \\"regulars\\", \\"computer\\": true');
    await route.fulfill({ response, body });
  });
  await openAt(page, "match-swarm", 400, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 128, distance: 110 }));
  await page.waitForTimeout(1000);
  const seen = () =>
    page.evaluate(() => ({
      alive: window.rts?.state().entities.length ?? 0,
      dead: window.rts?.fallen().length ?? 0,
    }));
  /** Until the battle is as large as it has to be for this. */
  const isLarge = async () => {
    await page.evaluate(() => window.rts?.step(100));
    await page.evaluate(() => window.rts?.rendered());
    const { alive, dead } = await seen();
    return dead > 130 && alive + dead > 320;
  };
  await expect.poll(isLarge, { timeout: 40_000, intervals: [10] }).toBe(true);
  const before = await seen();
  await page.evaluate(() => window.rts?.resume());
  const fighting = await frameGaps(page, 15_000);
  const after = await seen();
  console.log("match", JSON.stringify({ fighting, before, after }));
  expect(before.alive + before.dead).toBeGreaterThan(320);
  expect(fighting.late).toBe(0);
  expect(fighting.frames).toBeGreaterThan(870);
});

/** Seven trenches next to each other, in the middle of the map. */
const DITCHES = Array.from({ length: 7 }, (_, i) =>
  [8800, 16_800].map((x) => [x, 10_900 + 600 * i]),
);
/** Drones over them, and so many who shoot at those that several fall at once. */
const FLIGHTS = [
  ...[0, 1, 2, 3, 4].flatMap((k) => row(0, "gun_drone", 8, 11_100 + 700 * k, 9400, 950)),
  ...[0, 1].flatMap((k) => row(1, "rifle_squad", 9, 7900 - 600 * k, 9000, 950)),
];

test("gun drones that are shot down over trenches drop no frames", async ({ page }) => {
  await expectQuietMachine(page);
  await page.route("**/scenarios/match-swarm.json*", async (route) => {
    const response = await route.fetch();
    // It comes as a line of code that holds the text.
    const text = (all: string) => JSON.stringify(all).slice(1, -1);
    const body = (await response.text())
      .replace('\\"units\\": []', text(`"units": ${JSON.stringify(FLIGHTS)}`))
      .replace(
        '\\"base\\": \\"three_ways\\"',
        text(`"base": "three_ways", "trenches": ${JSON.stringify(DITCHES)}`),
      );
    await route.fulfill({ response, body });
  });
  await openAt(page, "match-swarm", 5, { fog: false });
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 122, distance: 70 }));
  await page.waitForTimeout(1000);
  const down = () =>
    page.evaluate(
      () => window.rts?.fallen().filter(({ model }) => model === "gun_drone").length ?? 0,
    );
  expect(await down()).toBe(0);
  await page.evaluate(() => window.rts?.resume());
  const falling = await frameGaps(page, 8000);
  const wrecks = await down();
  console.log("drones", JSON.stringify({ falling, wrecks }));
  expect(wrecks).toBeGreaterThan(5);
  expect(falling.late).toBe(0);
  expect(falling.frames).toBeGreaterThan(460);
});

test("the simulation keeps to its budget with 400 in battle", async ({ page }) => {
  await openAt(page, "big-battle", 0);
  const ticks = await page.evaluate(async () => {
    const times: number[] = [];
    for (let i = 0; i < 1200; i++) {
      await window.rts?.step();
      times.push(window.rts?.state().tickMs ?? Number.NaN);
    }
    return times.sort((a, b) => a - b);
  });
  const mean = ticks.reduce((sum, ms) => sum + ms, 0) / ticks.length;
  const [p99 = Number.NaN, longest] = [ticks[Math.ceil(ticks.length * 0.99) - 1], ticks.at(-1)];
  console.log("ticks", JSON.stringify({ mean, p99, longest }));
  // The budget in the brief.
  expect(mean).toBeLessThan(10);
  expect(p99).toBeLessThan(25);
});

test("the start screen, the way into the battle and the menu drop no frames", async ({ page }) => {
  await expectQuietMachine(page);
  await page.goto("/");
  await page.waitForFunction(() => window.rts !== undefined);
  const body = page.locator("body");
  await expect(body).toHaveAttribute("data-where", "start");
  await expect(body).not.toHaveClass(/covered/);
  await page.waitForTimeout(1000);
  const programs = () => page.evaluate(() => window.rts?.cost().programs);
  const compiled = await programs();
  const waiting = await frameGaps(page, 3000);

  const glide = frameGaps(page, 4000);
  await page.keyboard.press("Enter");
  const gliding = await glide;
  await expect(body).toHaveAttribute("data-where", "battle");

  const open = frameGaps(page, 3000);
  for (const key of ["Escape", "KeyK", "Escape", "Escape"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(500);
  }
  const pages = await open;
  await expect(body).toHaveAttribute("data-where", "battle");
  console.log("start screen", JSON.stringify({ waiting, gliding, pages }));
  expect([waiting.late, gliding.late, pages.late]).toEqual([0, 0, 0]);
  expect(gliding.frames).toBeGreaterThan(230);
  expect(await programs(), "a shader was compiled on the way").toBe(compiled);
});
