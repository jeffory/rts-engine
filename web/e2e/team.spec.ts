import { expect, type Page, test } from "@playwright/test";
import { openAt } from "./battle.ts";

const step = (page: Page, ticks: number) =>
  page.evaluate(async (ticks) => {
    await window.rts?.step(ticks);
    await window.rts?.rendered();
  }, ticks);
const command = (page: Page, player: number, action: object) =>
  page.evaluate(([player, action]) => window.rts?.command(player, action as never), [
    player,
    action,
  ] as const);

/** A machine gun team of ours in the sandbox, and who is in it at any time. */
async function team(page: Page, at_cm: [x: number, z: number]) {
  await command(page, 0, { spawn: { kind: "machine_gun_squad", at_cm } });
  await step(page, 1);
  const all = () => page.evaluate(() => window.rts?.state().entities ?? []);
  const unit = Math.max(...(await all()).map(({ unit }) => unit ?? -1));
  const members = async () => {
    const own = (await all()).filter((e) => e.unit === unit);
    return {
      people: own.filter(({ companion }) => !companion),
      drone: own.find(({ companion }) => companion),
    };
  };
  return { unit, members };
}

test("two people have a drone with them, which walks behind and never fires", async ({
  page,
}, info) => {
  const problems = await openAt(page, "sandbox", 0);
  const { unit, members } = await team(page, [10400, 20800]);
  const { people, drone } = await members();
  expect(people.map(({ weapon }) => weapon)).toEqual(["machine_gun", "rifle"]);
  expect(drone).toMatchObject({ kind: "machine_gun_squad", health: 100, gun: "packed" });
  expect(drone?.weapon).toBeUndefined();

  await page.evaluate(() => window.rts?.camera({ x: 104, z: 203, distance: 24 }));
  await command(page, 0, { move: { units: [unit], to_cm: [10400, 19600] } });
  await step(page, 40);
  expect((await members()).drone?.doing).toBe("walk");
  await page.screenshot({ path: info.outputPath("on-the-way.png") });

  await step(page, 150);
  // Its legs come to rest over a few pictures.
  for (let i = 0; i < 10; i++) await step(page, 1);
  const there = await members();
  expect(there.people[0]?.gun).toBe("ready");
  expect(there.drone?.doing).toBe("stand");
  const [gunner] = there.people;
  const away = [(there.drone?.x ?? 0) - (gunner?.x ?? 0), (there.drone?.z ?? 0) - (gunner?.z ?? 0)];
  expect(Math.hypot(...away)).toBeLessThan(4);
  await page.screenshot({ path: info.outputPath("at-the-gun.png") });
  expect(problems).toEqual([]);
});

test("the drone shuts down as soon as nobody of its team is left", async ({ page }, info) => {
  const problems = await openAt(page, "sandbox", 0, { fog: false });
  // Far away from the others, who would help. People never shoot at a drone.
  const { members } = await team(page, [6000, 22200]);
  for (const x of [6000, 6400]) {
    await command(page, 1, { spawn: { kind: "rifle_squad", at_cm: [x, 20400] } });
  }
  const shutDown = async () => {
    const fallen = await page.evaluate(() => window.rts?.fallen() ?? []);
    return fallen.filter(({ shutDown }) => shutDown).map(({ model }) => model);
  };
  let last = await members();
  for (let i = 0; i < 300 && last.people.length > 0; i++) {
    expect(last.drone).toBeDefined();
    expect(await shutDown()).toEqual([]);
    await step(page, 2);
    last = await members();
  }
  expect(last).toEqual({ people: [], drone: undefined });
  expect(await shutDown()).toEqual(["ammo_drone"]);
  // It lies where it stood, like everybody else.
  await page.evaluate(() => window.rts?.camera({ x: 60, z: 222, distance: 20 }));
  await step(page, 20);
  await page.screenshot({ path: info.outputPath("nobody-left.png") });
  expect(problems).toEqual([]);
});
