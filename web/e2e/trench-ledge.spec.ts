import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

/** The trench in `entrenched` runs from west to east here, and is 1.6 m deep. */
const [MIDDLE_Z, FLOOR, LEDGE, EDGE] = [128, -1.6, -0.6, 0.7];

const defenders = (page: Page) =>
  page.evaluate(() => window.rts?.state().entities.filter((e) => e.owner === 0) ?? []);
const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const programs = (page: Page) => page.evaluate(() => window.rts?.cost().programs);

test("soldiers get up on the ledge of a trench and shoot over the edge", async ({ page }, info) => {
  const problems = await openAt(page, "entrenched", 30);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 128, distance: 18, heading: 60 }));
  await step(page, 30);
  const shaders = await programs(page);
  const calm = await defenders(page);
  expect(calm).toHaveLength(8);
  for (const { drawn, doing } of calm) {
    expect(doing).toBe("watch");
    expect(drawn?.y).toBeGreaterThan(LEDGE - 0.12);
    expect(drawn?.y).toBeLessThan(LEDGE + 0.12);
  }
  await page.screenshot({ path: info.outputPath("waiting.png") });

  let shooting = 0;
  let below = 0;
  for (let i = 0; i < 60; i++) {
    await step(page, 10);
    for (const { id, doing, muzzle, drawn } of await defenders(page)) {
      if (doing === "brace") {
        shooting++;
        // Someone who has only just got up may still be raising it.
        if ((muzzle.y ?? 0) < EDGE) below++;
        expect(Math.abs((drawn?.z ?? 0) - MIDDLE_Z), `${id}`).toBeGreaterThan(0.2);
      }
    }
    if (i === 40) await page.screenshot({ path: info.outputPath("shooting.png") });
  }
  expect(shooting).toBeGreaterThan(40);
  expect(below / shooting).toBeLessThan(0.1);
  expect(await programs(page)).toBe(shaders);
  expect(problems).toEqual([]);
});

test("they get down to walk and up again, without a jump", async ({ page }) => {
  const problems = await openAt(page, "entrenched", 5);
  await page.evaluate(() => window.rts?.camera({ x: 124, z: 128, distance: 30 }));
  await step(page, 25);
  const units = [...new Set((await defenders(page)).map((e) => e.unit ?? -1))];
  await page.evaluate(
    (units) => window.rts?.command(0, { move: { units, to_cm: [11800, 12800] } }),
    units,
  );
  const heights = new Map<number, number[]>();
  for (let i = 0; i < 150; i++) {
    await step(page, 1);
    for (const { id = -1, drawn } of await defenders(page)) {
      if (drawn) heights.set(id, [...(heights.get(id) ?? []), drawn.y]);
    }
  }
  for (const [id, all] of heights) {
    expect(Math.min(...all), `${id}`).toBeLessThan(FLOOR + 0.15);
    expect(all.at(-1), `${id}`).toBeGreaterThan(LEDGE - 0.12);
    // One tick is a twentieth of a second.
    const steps = all.slice(1).map((y, i) => Math.abs(y - (all[i] ?? 0)));
    expect(Math.max(...steps), `${id}`).toBeLessThan(0.21);
  }
  expect(problems).toEqual([]);
});

test("rings, bars and clicks follow them up", async ({ page }) => {
  await openAt(page, "entrenched", 60);
  const { offsets, bar, metre } = await page.evaluate(async () => {
    const rts = window.rts;
    if (!rts) throw new Error("no debug API");
    rts.camera({ x: 128, z: 128, distance: 24 });
    const own = rts.state().entities.filter((e) => e.owner === 0);
    rts.select([own[0]?.unit ?? -1]);
    await rts.rendered();
    const bodies = rts.bodies();
    const all = rts.state().entities;
    // A click counts a metre above the feet, and those are a metre above the floor.
    const offsets = all.flatMap((e, i) => {
      const floor = rts.onPage(e.drawn?.x ?? 0, e.drawn?.z ?? 0);
      return e.owner === 0 && floor ? [floor.y - (bodies[i]?.y ?? 0)] : [];
    });
    const metre = (rts.onPage(129, 128)?.x ?? 0) - (rts.onPage(128, 128)?.x ?? 0);
    return { offsets, bar: rts.bars()[0], metre };
  });
  expect(offsets).toHaveLength(8);
  expect(metre).toBeGreaterThan(20);
  // From above, two metres upwards are less on the page than two metres sideways.
  for (const offset of offsets) expect(offset).toBeGreaterThan(1.1 * metre);
  expect(bar).toBeDefined();
});

test("the dead lie on the floor of the trench", async ({ page }, info) => {
  const problems = await openAt(page, "swarm-trench", 330);
  await page.evaluate(() => window.rts?.camera({ x: 128, z: 128, distance: 22, heading: 80 }));
  for (let i = 0; i < 12; i++) await step(page, 10);
  await page.screenshot({ path: info.outputPath("dead.png") });
  const lying = await page.evaluate(() => {
    const rts = window.rts;
    const inTrench = (rts?.fallen() ?? []).filter(({ z }) => Math.abs(z - 128) < 0.9);
    return inTrench.filter(({ age }) => age > 1).map(({ y }) => y);
  });
  expect(lying.length).toBeGreaterThan(2);
  for (const y of lying) expect(y).toBeLessThan(-1.4);
  expect(problems).toEqual([]);
});

test("they duck while a tank drives over them", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 1);
  await page.evaluate(() => window.rts?.camera({ x: 118, z: 162, distance: 20, heading: 60 }));
  await step(page, 25);
  const seen = await page.evaluate(async () => {
    const rts = window.rts;
    const all = () => rts?.state().entities ?? [];
    const tank = () => all().find((e) => e.kind === "heavy_vehicle" && e.owner === 0);
    const units = [tank()?.unit ?? -1];
    await rts?.command(0, { move: { units, to_cm: [11800, 14800] } });
    const seen: (string | undefined)[] = [];
    for (let i = 0; i < 260 && (tank()?.z ?? 0) > 154; i++) {
      await rts?.step(1);
      await rts?.rendered();
      const { x = 0, z = 0 } = tank() ?? {};
      for (const { drawn, doing } of all()) {
        if (drawn && Math.hypot(drawn.x - x, drawn.z - z) < 3) seen.push(doing);
      }
    }
    return seen;
  });
  await page.screenshot({ path: info.outputPath("after.png") });
  expect(seen.length).toBeGreaterThan(10);
  // Those on the ledge hide, and others walk about on the floor.
  for (const doing of seen) expect(doing).not.toMatch(/watch|brace|blind/);
  expect(problems).toEqual([]);
});
