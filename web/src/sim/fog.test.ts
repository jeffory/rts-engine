import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, test } from "vitest";
import { Surface, TerrainField } from "../terrain/field.ts";
import { TEST_DATA } from "../testing.ts";
import { GroundModule, SimModule } from "./module.ts";
import { decodeSmoke } from "./smoke.ts";
import { type BattleEvent, decodeSnapshot } from "./snapshot.ts";
import { decodeStructures } from "./structures.ts";
import { decodePlan, decodeWaits } from "./throws.ts";

const SIZE = 128;
/** Mine in the west, theirs in the east, 100 metres apart. */
const SCENARIO = {
  name: "fog",
  seed: 4,
  ticks: 100,
  map: { size_m: SIZE },
  sandbox: true,
  units: [
    { player: 0, kind: "squad", at_cm: [1000, 6400] },
    { player: 1, kind: "squad", at_cm: [11000, 6400] },
  ],
  structures: [{ player: 1, kind: "hut", at_cm: [11000, 9000], towards_cm: [0, 9000] }],
};

let wasm: Uint8Array<ArrayBuffer>;
beforeAll(async () => {
  wasm = new Uint8Array(await readFile(new URL("../../generated/sim.wasm", import.meta.url)));
});

async function begun(more: object = {}): Promise<{ sim: SimModule; ground: GroundModule }> {
  const [sim, ground] = await Promise.all([SimModule.create(wasm), GroundModule.create(wasm)]);
  sim.load(TEST_DATA, JSON.stringify({ ...SCENARIO, ...more }));
  sim.watchAs(0);
  ground.begin(sim.map());
  return { sim, ground };
}

/** What the page has after each look. */
function look({ sim, ground }: { sim: SimModule; ground: GroundModule }, field: TerrainField) {
  const changed = sim.terrain();
  if (changed) ground.change(changed);
  ground.look(sim.eyes());
  const known = ground.terrain();
  if (known) field.apply(known);
  const picture = ground.picture();
  return (x: number, z: number) => (picture[2 * (z * SIZE + x)] ?? 0) / 255;
}

const go = (units: number[], x: number, z: number) => ({
  move: { units, to_cm: [x, z] as [number, number], queue: false },
});

describe("what a player can know", () => {
  test("an enemy is only there while somebody sees them, and leaves a mark", async () => {
    const { sim } = await begun({
      units: [SCENARIO.units[0], { player: 1, kind: "truck", at_cm: [6600, 6400] }],
    });
    const now = () => decodeSnapshot(sim.snapshot());
    expect(new Set(now().unitIds)).toEqual(new Set([0, 1]));
    expect(now().marks).toEqual([]);
    sim.command(1, go([1], 12000, 6400));
    sim.step(150);
    const { unitIds, marks, tick } = now();
    expect(new Set(unitIds)).toEqual(new Set([0]));
    expect(marks).toMatchObject([{ unit: 1, kind: 2 }]);
    const [mark] = marks;
    expect(mark?.x).toBeGreaterThan(70);
    expect(mark?.x).toBeLessThan(90);
    expect(tick - (mark?.tick ?? 0)).toBeGreaterThan(20);
  });

  test("what an enemy has learned shows only while somebody sees them", async () => {
    const fought_s = 14;
    const { sim } = await begun({
      units: [
        { ...SCENARIO.units[0], fought_s },
        { player: 1, kind: "truck", at_cm: [6600, 6400], fought_s },
        { player: 1, kind: "squad", at_cm: [12000, 6400], fought_s },
      ],
    });
    const learned = () => [...decodeSnapshot(sim.snapshot()).learned];
    // The levels of the tests take 10 and 20 seconds. How far an enemy is to
    // the next one is never told.
    expect(learned()).toEqual([
      [0, { level: 1, percent: 40 }],
      [1, { level: 1, percent: 0 }],
    ]);
    sim.command(1, go([1], 12000, 6400));
    sim.step(150);
    expect(learned()).toMatchObject([[0, { level: 1 }]]);
  });

  test("in the sandbox the fog can be lifted", async () => {
    const { sim } = await begun();
    const units = () => new Set(decodeSnapshot(sim.snapshot()).unitIds);
    expect(units()).toEqual(new Set([0]));
    sim.command(0, { fog: { on: false } });
    sim.step(1);
    expect(units()).toEqual(new Set([0, 1]));
    sim.command(0, { fog: { on: true } });
    sim.step(1);
    expect(units()).toEqual(new Set([0]));
  });

  test("the picture of the ground says how far one sees", async () => {
    const battle = await begun();
    const field = new TerrainField();
    let seen = look(battle, field);
    expect(field.size).toBe(SIZE);
    expect([seen(12, 64), seen(60, 64), seen(100, 64)]).toEqual([1, 1, 0]);
    battle.sim.command(0, { fog: { on: false } });
    battle.sim.step(1);
    seen = look(battle, field);
    expect(seen(100, 64)).toBe(1);
  });

  test("a picture is as long as its map, also in the buffer of a larger one", async () => {
    const { sim, ground } = await begun({ map: { size_m: 2 * SIZE } });
    ground.look(sim.eyes());
    const large = ground.picture();
    expect(large.byteLength).toBe(2 * (2 * SIZE) ** 2);
    sim.load(TEST_DATA, JSON.stringify(SCENARIO));
    sim.watchAs(0);
    ground.begin(sim.map());
    ground.look(sim.eyes());
    const small = ground.picture(large.buffer);
    expect(small.byteLength).toBe(2 * SIZE ** 2);
  });

  test("ground and structures stay as they were seen last", async () => {
    const battle = await begun();
    const { sim } = battle;
    const field = new TerrainField();
    const huts = () => decodeStructures(sim.query("structures"));
    const at = () => field.surface[field.index(110, 90)];
    look(battle, field);
    expect([huts().length, at()]).toEqual([0, Surface.Soil]);
    sim.command(0, go([0], 7000, 8500));
    sim.step(400);
    look(battle, field);
    expect([huts().length, at()]).toEqual([1, Surface.Structure]);
    sim.command(0, go([0], 1000, 6400));
    sim.step(500);
    look(battle, field);
    expect([huts().length, at()]).toEqual([1, Surface.Structure]);
  });

  /** One unit on each side that can lay smoke. */
  async function smokers() {
    const layer = (player: number, x: number) => ({ player, kind: "smokers", at_cm: [x, 6400] });
    const { sim, ground } = await begun();
    const data = JSON.parse(TEST_DATA) as { units: Record<string, object> };
    const smoke = {
      ...{ reach_cm: 5000, clouds: 3, apart_cm: 600, radius_cm: 500 },
      ...{ every_ms: 0, flight_ms: 1000, lasts_s: 20, wait_s: 60 },
    };
    data.units.smokers = { ...data.units.squad, smoke };
    const units = [layer(0, 1000), layer(1, 11000)];
    sim.load(JSON.stringify(data), JSON.stringify({ ...SCENARIO, units }));
    sim.watchAs(0);
    ground.begin(sim.map());
    return { sim, ground };
  }

  test("smoke hides the ground behind it, and is told to those who see it", async () => {
    const { sim, ground } = await smokers();
    const clouds = () => decodeSmoke(sim.query("smoke"));
    const field = new TerrainField();
    let seen = look({ sim, ground }, field);
    expect([clouds(), seen(50, 64)]).toEqual([[], 1]);
    // Theirs is too far away to be seen from here.
    sim.command(1, { smoke: { units: [1], at_cm: [9500, 6400] } });
    sim.command(0, { smoke: { units: [0], at_cm: [3500, 6400] } });
    sim.step(1);
    expect(clouds().map(({ own, radius, lands, by }) => ({ own, radius, lands, by }))).toEqual(
      Array(3).fill({ own: true, radius: 0, lands: 19, by: 0 }),
    );
    sim.step(100);
    seen = look({ sim, ground }, field);
    expect([seen(25, 64), seen(50, 64)]).toEqual([1, 0]);
    expect(clouds()).toHaveLength(3);
    expect(clouds()[0]).toMatchObject({ x: expect.closeTo(35, 0), wide: 5, radius: 5, left: 319 });
    sim.command(0, { fog: { on: false } });
    sim.step(1);
    expect(clouds().map(({ own }) => own)).toEqual([true, true, true, false, false, false]);
    expect(clouds()[3]).toMatchObject({ left: undefined, by: undefined });
  });

  test("before an order for smoke the page hears where it would stand, and who has to wait", async () => {
    const { sim } = await smokers();
    const kinds = sim.info().unit_kinds;
    const smokes = kinds.map(({ name, smoke }) => [name, smoke] as const).filter(([, s]) => s);
    expect(smokes).toEqual([["smokers", true]]);
    const about = { what: "smoke" as const, player: 0, units: [0], queue: false };
    const plan = (at_cm: [number, number]) =>
      decodePlan(sim.query({ throw_at: { ...about, at_cm } }));
    const near = plan([3500, 6400]);
    expect(near).toMatchObject({ unit: 0, ready: "ready", waits: 0, reach: 50 });
    expect(near?.from.x).toBeCloseTo(10, -1);
    expect(near?.places.map(({ wide }) => wide)).toEqual([5, 5, 5]);
    expect(plan([9000, 6400])?.ready).toBe("too-far");
    const waits = () => decodeWaits(sim.query({ throw_waits: { what: "smoke", units: [0] } }));
    expect(waits()).toEqual([{ unit: 0, left: 0, all: 60 }]);
    sim.command(0, { smoke: { units: [0], at_cm: [3500, 6400] } });
    sim.step(21);
    expect(waits()[0]?.left).toBeCloseTo(59, 0);
    expect(plan([3500, 6400])).toMatchObject({ ready: "waits", waits: waits()[0]?.left });
    expect(decodePlan(sim.query({ throw_at: { ...about, units: [], at_cm: [0, 0] } }))).toBe(
      undefined,
    );
  });

  test("whoever is shot at from the dark cries out", async () => {
    const units = [
      { player: 0, kind: "truck", at_cm: [2000, 6400] },
      { player: 1, kind: "squad", at_cm: [6800, 6400] },
    ];
    const data = JSON.parse(TEST_DATA) as { units: Record<string, object> };
    data.units.truck = { ...data.units.truck, sees_cm: 2000 };
    const { sim } = await begun();
    sim.load(JSON.stringify(data), JSON.stringify({ ...SCENARIO, units }));
    sim.watchAs(0);
    const events: BattleEvent[] = [];
    for (let i = 0; i < 100; i++) {
      sim.step(1);
      events.push(...decodeSnapshot(sim.snapshot()).events);
    }
    const alarm = events.find(({ type }) => type === "alarm");
    expect(alarm).toMatchObject({ unit: 0, x: expect.closeTo(20, 0) });
    // From the east.
    expect(alarm?.type === "alarm" && alarm.heading).toBeCloseTo(Math.PI / 2);
    const shots = events.filter(({ type }) => type === "shot");
    expect(shots.length).toBeGreaterThan(0);
    for (const { entity, x } of shots) {
      expect(entity).toBe(-1);
      expect(x).toBeLessThan(50);
    }
  });

  test("nonsense for the ground is reported with the reason", async () => {
    const { ground } = await begun();
    expect(() => ground.change(new ArrayBuffer(16))).toThrow(/terrain/);
    expect(() => ground.look(new ArrayBuffer(0))).toThrow(/eyes/);
  });
});
