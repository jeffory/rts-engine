import { readdir, readFile } from "node:fs/promises";
import { beforeAll, describe, expect, test } from "vitest";
import type { Ledger } from "./ledger.ts";
import { joinData, type Match, SimModule } from "./module.ts";
import { decodeSnapshot, Order, orderIn, ownerIn } from "./snapshot.ts";
import { decodeStructures } from "./structures.ts";

const ROOT = new URL("../../../", import.meta.url);
const ME = 0;

let wasm: Uint8Array<ArrayBuffer>;
let data: string;
let scenario: string;
beforeAll(async () => {
  wasm = new Uint8Array(await readFile(new URL("web/generated/sim.wasm", ROOT)));
  const names = (await readdir(new URL("data/", ROOT))).filter((name) => name.endsWith(".json"));
  const files = names.map(async (name) => {
    return [name, await readFile(new URL(`data/${name}`, ROOT), "utf8")] as const;
  });
  data = joinData(Object.fromEntries(await Promise.all(files)));
  scenario = await readFile(new URL("scenarios/match-swarm.json", ROOT), "utf8");
});

/** The shipped match, as the first player sees it. */
async function begun(): Promise<SimModule> {
  const sim = await SimModule.create(wasm);
  sim.load(data, scenario);
  sim.watchAs(ME);
  return sim;
}

const ledgerOf = (sim: SimModule) => decodeSnapshot(sim.snapshot()).ledger as Ledger;

describe("a match", () => {
  test("says once who plays what, and what that costs", async () => {
    const sim = await begun();
    const info = sim.info();
    const match = info.skirmish as Match;
    expect(match.sides.map(({ player, computer }) => [player, computer])).toEqual([
      [0, false],
      [1, true],
    ]);
    expect(match.points).toHaveLength(7);
    expect(match.points.every(({ name }) => name.length > 0)).toBe(true);
    const mine = match.sides[0];
    const names = mine?.builds.map(({ structure }) => info.structures[structure]?.name);
    expect(names).toContain("barracks");
    expect(names).not.toContain("nest");
    const main = mine?.trains.find(({ structure }) => structure === mine.main);
    const unit = info.unit_kinds[main?.units[0]?.unit ?? -1];
    expect(unit?.can_build).toBe(true);
  });

  test("says of each kind what is not for it", async () => {
    const { unit_kinds, structures, skirmish } = (await begun()).info();
    const theirs = skirmish?.sides[1];
    const trained = theirs?.trains.flatMap(({ units }) => units) ?? [];
    const kinds = [...new Set(trained.map(({ unit }) => unit))].map((unit) => unit_kinds[unit]);
    expect(kinds.length).toBeGreaterThan(1);
    expect(kinds.every((kind) => kind && !kind.falls_back)).toBe(true);
    const grown = structures.filter(({ grows }) => grows).map(({ name }) => name);
    expect(grown).toEqual(["hive", "larder", "nest", "roost"]);
  });

  test("says what a side has learned that learns together", async () => {
    const sim = await SimModule.create(wasm);
    const start = JSON.parse(scenario);
    const [ours, others] = start.skirmish.sides;
    [ours.side, others.side, ours.fought_s] = [others.side, ours.side, 60_000];
    sim.load(data, JSON.stringify(start));
    sim.watchAs(ME);
    const [mine, theirs] = sim.info().skirmish?.sides ?? [];
    expect(mine?.learns?.length).toBeGreaterThan(1);
    expect(theirs?.learns).toBeNull();
    expect(ledgerOf(sim).learned).toEqual({ level: mine?.learns?.length, percent: 100 });
    const snapshot = decodeSnapshot(sim.snapshot());
    expect([...snapshot.learned.values()].every(({ level }) => level > 0)).toBe(true);
    expect((await begun()).info().skirmish?.sides[0]?.learns).toBeNull();
  });

  test("shows supplies, points and what is being trained", async () => {
    const sim = await begun();
    const match = sim.info().skirmish as Match;
    const before = ledgerOf(sim);
    expect(before).toMatchObject({ outcome: undefined, schools: [], coming: 0 });
    expect(before.points).toHaveLength(match.points.length);
    expect(before.points[0]).toEqual({
      owner: undefined,
      taker: undefined,
      held: 0,
      foughtOver: false,
    });
    const main = decodeStructures(sim.query("structures")).find(({ owner }) => owner === ME);
    const structure = main?.id ?? -1;
    const kinds = sim.info().unit_kinds;
    const course = match.sides[0]?.trains.find((t) => t.structure === main?.kind)?.units[0];
    const kind = kinds[course?.unit ?? -1]?.name ?? "";
    sim.command(ME, { train: { structure, kind } });
    sim.command(ME, { train: { structure, kind } });
    sim.command(ME, { rally: { structure, at_cm: [12_000, 20_000] } });
    sim.step(20);
    const after = ledgerOf(sim);
    expect(after.supplies).toBe(before.supplies - 2 * (course?.supplies ?? 0) + 1);
    expect([before.spent, after.spent]).toEqual([0, 2 * (course?.supplies ?? 0)]);
    expect(after.coming).toBeGreaterThan(0);
    expect(after.schools).toEqual([
      {
        structure,
        queue: [course?.unit, course?.unit],
        done: 1,
        rally: { x: 120, z: 200 },
      },
    ]);
    sim.command(ME, { cancel_training: { structure, place: 1 } });
    sim.step(1);
    expect(ledgerOf(sim).schools[0]?.queue).toEqual([course?.unit]);
    expect(ledgerOf(sim).spent, "it comes back").toBe(course?.supplies);
  });

  test("tells of units that tear something down", async () => {
    const sim = await SimModule.create(wasm);
    const match = JSON.parse(scenario);
    match.units = [{ player: ME, kind: "heavy_vehicle", at_cm: [12_800, 9_000] }];
    match.fog = false;
    sim.load(data, JSON.stringify(match));
    sim.watchAs(ME);
    const theirs = decodeStructures(sim.query("structures")).find(({ owner }) => owner !== ME);
    sim.command(ME, { raze: { units: [0], structure: theirs?.id ?? -1 } });
    sim.step(1);
    const packed = decodeSnapshot(sim.snapshot()).packed[0] ?? 0;
    expect(orderIn(packed)).toBe(Order.Raze);
    expect(ownerIn(packed)).toBe(ME);
  });

  test("ends with a report of how it went", async () => {
    const sim = await begun();
    sim.step(20 * 21);
    const { skirmish } = sim.report();
    expect(skirmish).toMatchObject({ over: false, winner: null, every_s: 10 });
    expect(skirmish?.sides[0]?.points).toHaveLength(3);
  });
});

test("whoever only watches gets the figures of both sides, and sees everybody", async () => {
  const sim = await SimModule.create(wasm);
  const start = JSON.parse(scenario);
  for (const side of start.skirmish.sides) side.computer = true;
  sim.load(data, JSON.stringify(start));
  sim.step(20 * 60);
  const { ledgers, ledger, packed } = decodeSnapshot(sim.snapshot());
  expect(ledgers).toHaveLength(2);
  expect(ledger).toBe(ledgers[0]);
  // Both have begun to spend, and each by its own plan.
  expect(ledgers.every(({ spent }) => spent > 0)).toBe(true);
  expect(ledgers.every(({ points }) => points.length === 7)).toBe(true);
  expect(new Set(packed.map(ownerIn))).toEqual(new Set([0, 1]));
  // Both have fog all the same, and only the page is told of none.
  expect(new Int32Array(sim.eyes())[0]).toBe(0);
  // One of the two knows only its own, as long as they have not met.
  sim.load(data, JSON.stringify(start));
  sim.watchAs(ME);
  sim.step(20);
  const mine = decodeSnapshot(sim.snapshot());
  expect(mine.ledgers).toEqual([mine.ledger]);
  expect(new Set(mine.packed.map(ownerIn))).toEqual(new Set([ME]));
  expect(new Int32Array(sim.eyes())[0]).toBe(1);
});

test("other battles have no ledger", async () => {
  const sim = await SimModule.create(wasm);
  const units = [{ player: 0, kind: "rifle_squad", at_cm: [1000, 1000] }];
  sim.load(data, JSON.stringify({ name: "t", seed: 1, ticks: 1, map: { size_m: 64 }, units }));
  sim.watchAs(ME);
  expect(decodeSnapshot(sim.snapshot()).ledger).toBeUndefined();
  expect(sim.info().skirmish).toBeNull();
  expect(sim.report().skirmish).toBeUndefined();
});
