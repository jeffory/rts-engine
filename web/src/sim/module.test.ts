import { readFile } from "node:fs/promises";
import { beforeAll, describe, expect, test } from "vitest";
import { Surface, TerrainField } from "../terrain/field.ts";
import { TEST_DATA, TEST_FILES } from "../testing.ts";
import { decodeBattle } from "./battle.ts";
import { decodeFirings } from "./firing.ts";
import { decodeMines } from "./mines.ts";
import { type Action, joinData, SimModule } from "./module.ts";
import { decodeRefuge } from "./refuge.ts";
import { decodeRoutes } from "./routes.ts";
import {
  type BattleEvent,
  decodeSnapshot,
  healthIn,
  isDazed,
  isInside,
  isWorking,
  kindIn,
  Order,
  orderIn,
  ownerIn,
  ownKindIn,
  Role,
  roleIn,
  suppressionIn,
  Thrown,
  weaponIn,
} from "./snapshot.ts";
import { decodeSite, decodeStructures } from "./structures.ts";
import { decodeLinesOfFire, decodePlaces, decodeWorth } from "./tactics.ts";
import { decodePlan, decodeWaits } from "./throws.ts";
import { decodeTrenches, decodeWallPreview } from "./trenches.ts";
import { decodeWork } from "./work.ts";

const SCENARIO = JSON.stringify({
  name: "bindings",
  seed: 4,
  ticks: 100,
  map: { size_m: 128 },
  sandbox: true,
  // They are 70 metres apart.
  fog: false,
  units: [
    { player: 0, kind: "truck", at_cm: [1000, 2000] },
    { player: 1, kind: "squad", at_cm: [6000, 7000] },
  ],
});

let wasm: Uint8Array<ArrayBuffer>;
beforeAll(async () => {
  wasm = new Uint8Array(await readFile(new URL("../../generated/sim.wasm", import.meta.url)));
});

async function loaded(seed?: bigint): Promise<SimModule> {
  const sim = await SimModule.create(wasm);
  sim.load(TEST_DATA, SCENARIO, seed);
  return sim;
}

describe("SimModule", () => {
  test("the module needs nothing from its host", async () => {
    expect(WebAssembly.Module.imports(await WebAssembly.compile(wasm))).toEqual([]);
  });

  test("snapshots decode to the units the scenario placed", async () => {
    const snapshot = decodeSnapshot((await loaded()).snapshot());
    expect(snapshot.tick).toBe(0);
    expect([...snapshot.ids]).toEqual([0, 1, 2, 3]);
    expect([...snapshot.unitIds]).toEqual([0, 1, 1, 1]);
    expect(snapshot.kindOf(0)).toBe(2);
    expect(snapshot.ownerOf(0)).toBe(0);
    expect(snapshot.ownerOf(3)).toBe(1);
    expect(Math.abs(snapshot.xOf(0) - 10)).toBeLessThan(1);
    expect(Math.abs(snapshot.zOf(0) - 20)).toBeLessThan(1);
  });

  test("describes the battle so the renderer can name unit kinds", async () => {
    expect((await loaded()).info()).toEqual({
      map_size_m: 128,
      skirmish: null,
      unit_kinds: [
        {
          name: "sappers",
          about: "Digs and builds.",
          radius_cm: 35,
          digs: true,
          can_build: true,
          repairs: true,
          steers: false,
          movement: "foot",
          only_in_matches: false,
          used_up: false,
          falls_back: true,
          answers_fire: false,
          can_garrison: false,
          uses_tunnels: false,
          clings: false,
          picks_harmless: false,
          digs_tunnels: false,
          uses_cover: true,
          fires_at_places: false,
          smoke: false,
          grenades: null,
          members: 3,
          sees_m: 65,
          charges_cm: 0,
          assault_percent: 0,
          assault_low_percent: 100,
          learns: true,
          armour: [0, 0, 0],
          weapons: [[1, 3]],
          companion: null,
          unfed_reload_percent: 100,
        },
        {
          name: "squad",
          about: "",
          radius_cm: 35,
          digs: false,
          can_build: false,
          repairs: false,
          steers: false,
          movement: "foot",
          only_in_matches: false,
          used_up: false,
          falls_back: true,
          answers_fire: false,
          can_garrison: true,
          uses_tunnels: false,
          clings: false,
          picks_harmless: false,
          digs_tunnels: false,
          uses_cover: true,
          fires_at_places: false,
          smoke: false,
          grenades: null,
          members: 3,
          sees_m: 65,
          charges_cm: 0,
          assault_percent: 0,
          assault_low_percent: 100,
          learns: true,
          armour: [0, 0, 0],
          weapons: [[1, 3]],
          companion: null,
          unfed_reload_percent: 100,
        },
        {
          name: "truck",
          about: "",
          radius_cm: 150,
          digs: false,
          can_build: false,
          repairs: false,
          steers: true,
          movement: "wheels",
          only_in_matches: false,
          used_up: false,
          falls_back: true,
          answers_fire: false,
          can_garrison: false,
          uses_tunnels: false,
          clings: false,
          picks_harmless: false,
          digs_tunnels: false,
          uses_cover: false,
          fires_at_places: false,
          smoke: false,
          grenades: null,
          members: 1,
          sees_m: 65,
          charges_cm: 0,
          assault_percent: 0,
          assault_low_percent: 100,
          learns: true,
          armour: [5, 5, 5],
          weapons: [],
          companion: null,
          unfed_reload_percent: 100,
        },
        {
          name: "wagon",
          about: "",
          radius_cm: 45,
          digs: false,
          can_build: false,
          repairs: false,
          steers: false,
          movement: "foot",
          only_in_matches: false,
          used_up: false,
          falls_back: true,
          answers_fire: false,
          can_garrison: false,
          uses_tunnels: false,
          clings: false,
          picks_harmless: false,
          digs_tunnels: false,
          uses_cover: true,
          fires_at_places: false,
          smoke: false,
          grenades: null,
          members: 1,
          sees_m: 0,
          charges_cm: 0,
          assault_percent: 0,
          assault_low_percent: 100,
          learns: false,
          armour: [0, 0, 0],
          weapons: [],
          companion: null,
          unfed_reload_percent: 100,
        },
        {
          name: "weapon_team",
          about: "",
          radius_cm: 35,
          digs: false,
          can_build: false,
          repairs: false,
          steers: false,
          movement: "foot",
          only_in_matches: false,
          used_up: false,
          falls_back: true,
          answers_fire: false,
          can_garrison: false,
          uses_tunnels: false,
          clings: false,
          picks_harmless: false,
          digs_tunnels: false,
          uses_cover: true,
          fires_at_places: false,
          smoke: false,
          grenades: null,
          members: 2,
          sees_m: 65,
          charges_cm: 0,
          assault_percent: 0,
          assault_low_percent: 100,
          learns: true,
          armour: [0, 0, 0],
          weapons: [
            [2, 1],
            [1, 1],
          ],
          companion: 3,
          unfed_reload_percent: 200,
        },
      ],
      weapons: [
        {
          name: "mortar",
          range_cm: 9000,
          min_range_cm: 1500,
          arc_deg: 360,
          blast_cm: 400,
          at_places: true,
          melee: false,
          spends_itself: false,
          lobs: true,
          setup_ms: 0,
        },
        {
          name: "rifle",
          range_cm: 5000,
          min_range_cm: 0,
          arc_deg: 360,
          blast_cm: 0,
          at_places: false,
          melee: false,
          spends_itself: false,
          lobs: false,
          setup_ms: 0,
        },
        {
          name: "support_gun",
          range_cm: 6000,
          min_range_cm: 0,
          arc_deg: 90,
          blast_cm: 0,
          at_places: false,
          melee: false,
          spends_itself: false,
          lobs: false,
          setup_ms: 2000,
        },
        {
          name: "trap",
          range_cm: 80,
          min_range_cm: 0,
          arc_deg: 360,
          blast_cm: 300,
          at_places: false,
          melee: false,
          spends_itself: false,
          lobs: false,
          setup_ms: 0,
        },
      ],
      structures: [
        {
          name: "hut",
          about: "",
          may_build: true,
          only_in_matches: false,
          build_s: 20,
          grows: false,
          tunnel: false,
          width_cm: 400,
          depth_cm: 400,
          height_cm: 210,
          port_height_cm: 120,
          port_arc_deg: 90,
          ports: [
            [0, 275, 0, 1],
            [-275, 50, -1, 0],
            [275, 0, 1, 0],
          ],
          door: [40, -300, 0, -1],
          // Next to the door where there is room, then further in.
          places: [
            [-50, -110],
            [-5, -25],
            [-50, 60],
          ],
          razed_by: [],
          gun: null,
        },
      ],
      may_lay: ["low_wall", "wire", "mines"],
      levels: [
        { name: "Trained", after_s: 10, hit_percent: 120 },
        { name: "Master", after_s: 20, hit_percent: 140 },
      ],
      targets: [
        {
          kinds: [0, 1, 4],
          structure: null,
          by: [
            { kind: 0, effect: "well", catch: null },
            { kind: 1, effect: "well", catch: null },
            { kind: 4, effect: "little", catch: null },
            { kind: 2, effect: "nothing", catch: null },
          ],
        },
        {
          kinds: [2],
          structure: null,
          by: [
            { kind: 0, effect: "well", catch: null },
            { kind: 1, effect: "well", catch: null },
            { kind: 4, effect: "little", catch: null },
            { kind: 2, effect: "nothing", catch: null },
          ],
        },
        {
          kinds: [],
          structure: 0,
          by: [
            { kind: 0, effect: "little", catch: "up_close" },
            { kind: 1, effect: "little", catch: "up_close" },
            { kind: 2, effect: "nothing", catch: null },
            { kind: 4, effect: "little", catch: "up_close" },
          ],
        },
      ],
      sandbox: true,
      hold: null,
      briefing: "",
    });
  });

  test("what goes along with a unit is one of its entities, but of another kind", async () => {
    const units = [{ kind: "weapon_team", player: 0, at_cm: [2000, 2000] }];
    const sim = await loaded();
    sim.load(TEST_DATA, JSON.stringify({ ...JSON.parse(SCENARIO), units }));
    const { packed, unitIds, count } = decodeSnapshot(sim.snapshot());
    expect(count).toBe(3);
    expect([...unitIds]).toEqual([0, 0, 0]);
    const kinds = sim.info().unit_kinds;
    expect([...packed].map((of) => kinds[kindIn(of)]?.name)).toEqual(Array(3).fill("weapon_team"));
    expect([...packed].map((of) => kinds[ownKindIn(of)]?.name)).toEqual([
      "weapon_team",
      "weapon_team",
      "wagon",
    ]);
  });

  test("a companion that goes with the last of its people is told to be shut down", async () => {
    const units = [
      { kind: "weapon_team", player: 0, at_cm: [2000, 2000] },
      ...[1500, 2000, 2500].map((x) => ({ kind: "squad", player: 1, at_cm: [x, 4000] })),
    ];
    const sim = await loaded();
    sim.load(TEST_DATA, JSON.stringify({ ...JSON.parse(SCENARIO), units }));
    const kinds = sim.info().unit_kinds;
    const deaths: [string | undefined, boolean | undefined][] = [];
    for (let i = 0; i < 120 && deaths.length < 3; i++) {
      sim.step(10);
      for (const event of decodeSnapshot(sim.snapshot()).events) {
        if (event.type !== "death" || event.owner !== 0) continue;
        deaths.push([kinds[event.kind]?.name, event.shutDown]);
      }
    }
    expect(deaths.slice(0, 2)).toEqual([
      ["weapon_team", false],
      ["weapon_team", false],
    ]);
    expect(deaths[2]).toEqual(["wagon", true]);
  });

  test("commands move units, and other players cannot give them", async () => {
    const sim = await loaded();
    const start = decodeSnapshot(sim.snapshot()).xOf(0);
    sim.command(1, { move: { units: [0], to_cm: [9000, 2000] } });
    sim.step(20);
    expect(decodeSnapshot(sim.snapshot()).xOf(0)).toBe(start);
    sim.command(0, { move: { units: [0], to_cm: [9000, 2000] } });
    sim.step(40);
    expect(decodeSnapshot(sim.snapshot()).xOf(0)).toBeGreaterThan(start + 9);
  });

  test("a place can be asked about, and is then fired at unless their own side is there", async () => {
    const kinds = JSON.parse(TEST_FILES.units);
    kinds.mortars = { ...kinds.squad, weapons: [["mortar", 2]] };
    const data = joinData({ ...TEST_FILES, units: JSON.stringify(kinds) });
    const mortars = { player: 0, kind: "mortars", at_cm: [2000, 2000] };
    const friends = { player: 0, kind: "squad", at_cm: [2000, 9000] };
    const units = [mortars, { ...friends, player: 1 }, friends];
    const sim = await SimModule.create(wasm);
    sim.load(data, JSON.stringify({ ...JSON.parse(SCENARIO), units }));
    expect(sim.info().unit_kinds.map((kind) => kind.fires_at_places)).toContain(true);
    const at = (z: number) => ({ units: [0], at_cm: [2000, z] as [number, number] });
    const verdict = (z: number) =>
      decodeFirings(sim.query({ fire_at: { player: 0, ...at(z) } })).map(({ verdict }) => verdict);
    expect([2500, 6000, 9000, 12_000].map(verdict)).toEqual([
      ["too-close"],
      ["fires"],
      ["own-side"],
      ["too-far"],
    ]);
    const order = () => orderIn(decodeSnapshot(sim.snapshot()).packed[0] ?? 0);
    const told = (z: number) => {
      sim.command(0, { fire_at: at(z) });
      sim.step(2);
      return decodeFirings(sim.query({ fired_at: { units: [0, 1, 2] } }));
    };
    expect(told(6000)).toMatchObject([{ unit: 0, verdict: "fires", at: { x: 20, z: 60 } }]);
    expect(order()).toBe(Order.FireAt);
    expect(told(9000)).toMatchObject([{ unit: 0, verdict: "own-side" }]);
    expect(order()).toBe(Order.Hold);
  });

  test("while it stands still it shows what has been ordered, and does none of it", async () => {
    const [sim, other] = [await loaded(), await loaded()];
    const order = { move: { units: [1], to_cm: [9000, 7000] as [number, number] } };
    const shown = () => ({
      order: orderIn(decodeSnapshot(sim.snapshot()).packed[1] ?? 0),
      goal: decodeRoutes(sim.query({ routes: { units: [1] } }))[0]
        ?.points.at(-1)
        ?.map(Math.round),
    });
    sim.command(1, order);
    expect(shown()).toEqual({ order: Order.None, goal: undefined });
    sim.standStill(true);
    expect(shown()).toEqual({ order: Order.Move, goal: [89, 70] });
    const queued = { move: { ...order.move, to_cm: [9000, 3000] as [number, number] } };
    sim.command(1, { move: { ...queued.move, queue: true } });
    expect(shown().goal).toEqual([90, 30]);
    expect(sim.tick).toBe(0);
    expect(sim.hash()).toBe(other.hash());

    other.command(1, order);
    other.command(1, { move: { ...queued.move, queue: true } });
    sim.standStill(false);
    for (const battle of [sim, other]) battle.step(30);
    expect(sim.hash()).toBe(other.hash());
    expect(sim.replay()).toBe(other.replay());
  });

  test("snapshots say which way a unit faces", async () => {
    const sim = await loaded();
    sim.command(0, { move: { units: [0], to_cm: [9000, 2000] } });
    sim.step(40);
    const snapshot = decodeSnapshot(sim.snapshot());
    expect(snapshot.facingXOf(0)).toBeCloseTo(1, 1);
    expect(snapshot.facingZOf(0)).toBeCloseTo(0, 1);
  });

  test("routes lead from a unit to its place and its queued orders", async () => {
    const sim = await loaded();
    expect(decodeRoutes(sim.query({ routes: { units: [0, 1] } }))).toEqual([
      { unit: 0, points: [], places: [], targets: [], stops: [], ward: undefined },
      { unit: 1, points: [], places: [], targets: [], stops: [], ward: undefined },
    ]);
    sim.command(1, { move: { units: [1], to_cm: [9000, 7000] } });
    sim.command(1, { move: { units: [1], to_cm: [9000, 3000], queue: true } });
    sim.step(1);
    const [route] = decodeRoutes(sim.query({ routes: { units: [1] } }));
    expect(route?.places).toHaveLength(3);
    expect(Math.abs((route?.points[0]?.[0] ?? 0) - 60)).toBeLessThan(3);
    expect(route?.points.at(-1)).toEqual([90, 30]);
  });

  test("the route of an attack ends where they open fire, and says at whom", async () => {
    const sim = await loaded();
    sim.command(1, { attack: { units: [1], target: 0 } });
    sim.command(1, { move: { units: [1], to_cm: [9000, 3000], queue: true } });
    sim.step(3);
    const [idle, route] = decodeRoutes(sim.query({ routes: { units: [0, 1] } }));
    expect(idle).toEqual({
      unit: 0,
      points: [],
      places: [],
      targets: [],
      stops: [],
      ward: undefined,
    });
    expect(route).toMatchObject({ unit: 1, places: [], targets: [{ unit: 0 }] });
    const [x, z] = route?.points.at(-2) ?? [0, 0];
    expect(route?.targets[0]?.from).toEqual([x, z]);
    // The rifles of the test data reach 50 metres.
    expect(Math.abs(Math.hypot(x - 10, z - 20) - 50)).toBeLessThan(3);
    expect(route?.points.at(-1)).toEqual([90, 30]);
  });

  test("the page is told who falls back, and where to", async () => {
    const sim = await loaded();
    const refuge = () => decodeRefuge(sim.query({ refuge: { player: 1 } }));
    const edge = refuge()?.edge ?? { x: 0, z: 0 };
    expect(refuge()).toEqual({ ...edge, radius: 16, edge, chosen: false, left: 6, tended: [] });
    const inside = Math.min(edge.x, edge.z, 128 - edge.x, 128 - edge.z);
    expect(Math.abs(inside - 20)).toBeLessThan(1);
    sim.command(1, { fall_back_to: { at_cm: [6000, 3000] } });
    sim.command(1, { fall_back: { units: [1] } });
    sim.step(1);
    expect(refuge()).toMatchObject({ edge, chosen: true });
    const { packed } = decodeSnapshot(sim.snapshot());
    expect([orderIn(packed[1] ?? 0), ownerIn(packed[1] ?? 0)]).toEqual([Order.FallBack, 1]);
    const [route] = decodeRoutes(sim.query({ routes: { units: [1] } }));
    const [x = 0, z = 0] = route?.points.at(-1) ?? [];
    expect(Math.hypot(x - 60, z - 30)).toBeLessThan(3);
    sim.command(1, { fall_back_to: {} });
    sim.step(1);
    expect(refuge()?.chosen).toBe(false);
    expect(decodeRefuge(sim.query({ refuge: { player: 7 } }))).toBeUndefined();
  });

  test("the page is told of a patrol and of whom somebody guards", async () => {
    const sim = await loaded();
    const order = (i: number) => {
      const packed = decodeSnapshot(sim.snapshot()).packed[i] ?? 0;
      return { order: orderIn(packed), owner: ownerIn(packed) };
    };
    const places: [number, number][] = [
      [9000, 7000],
      [9000, 3000],
    ];
    for (const to_cm of places) sim.command(1, { patrol: { units: [1], to_cm, queue: true } });
    sim.step(1);
    expect(order(1)).toEqual({ order: Order.Patrol, owner: 1 });
    const [route] = decodeRoutes(sim.query({ routes: { units: [1] } }));
    const [start, ...others] = route?.stops ?? [];
    expect(Math.hypot((start?.[0] ?? 0) - 60, (start?.[1] ?? 0) - 70)).toBeLessThan(2);
    expect(others).toEqual(places.map((place) => place.map((cm) => cm / 100)));

    sim.command(0, { spawn: { kind: "squad", at_cm: [2000, 2000] } });
    sim.command(0, { guard: { units: [2], target: 0 } });
    sim.step(1);
    expect(order(4)).toEqual({ order: Order.Guard, owner: 0 });
    expect(decodeRoutes(sim.query({ routes: { units: [2] } }))).toMatchObject([
      { unit: 2, ward: 0, stops: [] },
    ]);
  });

  test("a trench preview marks what is blocked, and a plan shows how far it has come", async () => {
    const sim = await SimModule.create(wasm);
    const scenario = {
      name: "t",
      seed: 1,
      ticks: 1,
      map: {
        size_m: 96,
        walls: [
          {
            line_cm: [
              [3000, 3050],
              [3000, 3051],
            ],
            height_cm: 300,
          },
        ],
      },
      units: [{ player: 0, kind: "sappers", at_cm: [2000, 2700] }],
    };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    const line_cm: [number, number][] = [
      [2000, 3050],
      [3500, 3050],
    ];
    const [preview] = decodeTrenches(sim.query({ trench_preview: { player: 0, line_cm } }));
    expect(preview?.sections).toHaveLength(15);
    expect(preview?.sections[0]).toMatchObject({ x: 20.5, z: 30.5, state: "open", left: 1.6 });
    expect(preview?.sections[0]?.heading).toBeCloseTo(Math.PI / 2);
    expect(preview?.sections[9]?.state).toBe("blocked");

    const before = decodeSnapshot(sim.snapshot()).trenchChanges;
    expect(decodeWork(sim.query({ work: { unit: 0 } }), sim.info())).toBeUndefined();
    sim.command(0, { dig: { units: [0], line_cm } });
    sim.step(150);
    const snapshot = decodeSnapshot(sim.snapshot());
    expect(Array.from(snapshot.packed, orderIn)).toEqual([Order.Dig, Order.Dig, Order.Dig]);
    expect(snapshot.trenchChanges).toBeGreaterThan(before);
    expect(Array.from(snapshot.packed).some(isWorking)).toBe(true);
    expect(snapshot.ownerOf(0)).toBe(0);
    const [plan] = decodeTrenches(sim.query("trenches"));
    expect(plan).toMatchObject({ id: 0, owner: 0, finished: false });
    expect(plan?.sections[0]?.left).toBeLessThan(1.6);
    expect(preview?.percent).toBe(0);
    expect(plan?.percent).toBeGreaterThan(0);
    expect(plan?.percent).toBeLessThan(50);
    expect(decodeWork(sim.query({ work: { unit: 0 } }), sim.info())).toEqual({
      percent: plan?.percent,
      mending: false,
      another: false,
      waits: undefined,
      builds: undefined,
    });
  });

  test("a low wall is planned and laid like a trench", async () => {
    const sim = await SimModule.create(wasm);
    const scenario = {
      name: "t",
      seed: 1,
      ticks: 1,
      map: {
        size_m: 96,
        low_walls: [
          [
            [5000, 3050],
            [6000, 3050],
          ],
        ],
      },
      units: [{ player: 0, kind: "sappers", at_cm: [2000, 2700] }],
    };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    const field = new TerrainField();
    field.apply(sim.terrain() ?? new ArrayBuffer(0));
    expect(field.surface[field.index(55, 30)]).toBe(Surface.LowWall3);
    expect(field.heightAt(55.5, 30.5)).toBeGreaterThan(0.8);
    expect(field.height[field.index(55, 30)], "the ground below it").toBe(0);

    const line_cm: [number, number][] = [
      [2000, 3050],
      [3000, 3050],
    ];
    const ask = () => decodeWallPreview(sim.query({ wall_preview: { player: 0, line_cm } }));
    expect(ask()).toMatchObject({ left: 40, most: 40 });
    expect(ask().sections).toHaveLength(10);
    expect(ask().sections[0]).toMatchObject({ x: 20.5, z: 30.5, state: "open", left: 0.9 });
    sim.command(0, { lay_wall: { units: [0], line_cm } });
    sim.step(100);
    expect(ask()).toMatchObject({ left: 30 });
    expect(orderIn(decodeSnapshot(sim.snapshot()).packed[0] ?? 0)).toBe(Order.LayWall);
    const [plan] = decodeTrenches(sim.query("trenches"));
    expect(plan).toMatchObject({ id: 0, owner: 0, finished: false, wall: true });
    expect(plan?.percent).toBeGreaterThan(0);
    expect(plan?.sections[1]?.left).toBeLessThan(0.9);
    const patch = sim.terrain();
    if (patch) field.apply(patch);
    const layers = [Surface.LowWall1, Surface.LowWall2, Surface.LowWall3] as number[];
    expect(layers).toContain(field.surface[field.index(21, 30)]);
    sim.step(600);
    expect(decodeTrenches(sim.query("trenches"))).toEqual([]);
  });

  test("wire is planned and laid in the same way, with a mark of its own", async () => {
    const sim = await SimModule.create(wasm);
    const scenario = {
      name: "t",
      seed: 1,
      ticks: 1,
      map: { size_m: 96 },
      units: [{ player: 0, kind: "sappers", at_cm: [2000, 2700] }],
    };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    const field = new TerrainField();
    field.apply(sim.terrain() ?? new ArrayBuffer(0));
    const line_cm: [number, number][] = [
      [2000, 3000],
      [3000, 3000],
    ];
    const ask = () => decodeWallPreview(sim.query({ wire_preview: { player: 0, line_cm } }));
    expect(ask()).toMatchObject({ left: 30, most: 30 });
    expect(ask().sections).toHaveLength(10);
    sim.command(0, { lay_wire: { units: [0], line_cm } });
    sim.step(100);
    expect(ask()).toMatchObject({ left: 20 });
    expect(orderIn(decodeSnapshot(sim.snapshot()).packed[0] ?? 0)).toBe(Order.LayWire);
    const [plan] = decodeTrenches(sim.query("trenches"));
    expect(plan).toMatchObject({ owner: 0, finished: false, wall: false, wire: true });
    sim.step(1000);
    expect(decodeTrenches(sim.query("trenches"))).toEqual([]);
    const patch = sim.terrain();
    if (patch) field.apply(patch);
    expect(field.surface[field.index(25, 29)]).toBe(Surface.Wire2);
    expect(field.surface[field.index(25, 30)]).toBe(Surface.Wire2);
    expect(field.heightAt(25.5, 30)).toBe(0);
  });

  test("mines are counted one by one, and a side only knows of its own", async () => {
    const sim = await SimModule.create(wasm);
    const scenario = {
      name: "t",
      seed: 1,
      ticks: 1,
      map: { size_m: 96 },
      units: [{ player: 0, kind: "sappers", at_cm: [2000, 2700] }],
      mines: [
        {
          player: 1,
          line_cm: [
            [7000, 7000],
            [8000, 7000],
          ],
        },
      ],
    };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    const line_cm: [number, number][] = [
      [2000, 3000],
      [3000, 3000],
    ];
    sim.watchAs(0);
    const ask = () => decodeWallPreview(sim.query({ mine_preview: { player: 0, line_cm } }));
    const known = () => decodeMines(sim.query("mines"), 0);
    expect(ask()).toMatchObject({ left: 6, most: 6 });
    // By turns on the two sides of the line.
    const places = ask().sections.map(({ x, z }) => [x, z]);
    expect(places).toHaveLength(4);
    expect(new Set(places.map(([, z]) => z)).size).toBe(2);
    expect(known()).toEqual([]);
    sim.command(0, { lay_mines: { units: [0], line_cm } });
    sim.step(5);
    expect(orderIn(decodeSnapshot(sim.snapshot()).packed[0] ?? 0)).toBe(Order.LayMines);
    const [plan] = decodeTrenches(sim.query("trenches"));
    expect(plan).toMatchObject({ owner: 0, wall: false, wire: false, mines: true });
    const told = decodeSnapshot(sim.snapshot()).trenchChanges;
    sim.step(2000);
    expect(decodeTrenches(sim.query("trenches"))).toEqual([]);
    expect(known().map(({ x, z }) => [x, z])).toEqual(places);
    expect(known().every(({ own }) => own)).toBe(true);
    expect(ask()).toMatchObject({ left: 2 });
    expect(decodeSnapshot(sim.snapshot()).trenchChanges, "the page has to ask again").not.toBe(
      told,
    );
  });

  test("a trench of the map is listed once it is damaged, and can be mended", async () => {
    const sim = await SimModule.create(wasm);
    const line_cm: [number, number][] = [
      [2000, 3050],
      [3500, 3050],
    ];
    const scenario = {
      name: "t",
      seed: 1,
      ticks: 1,
      sandbox: true,
      map: { size_m: 96, trenches: [line_cm] },
      units: [{ player: 0, kind: "sappers", at_cm: [2700, 2700] }],
    };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    const listed = () => decodeTrenches(sim.query("trenches"));
    expect(listed()).toEqual([]);
    sim.command(0, { explode: { at_cm: [2700, 3050], radius_cm: 180, depth_cm: 55 } });
    sim.step(1);
    const [damaged] = listed();
    expect(damaged).toMatchObject({ owner: -1, finished: true });
    sim.command(0, { resume_digging: { units: [0], trench: damaged?.id ?? -1, queue: false } });
    sim.step(20);
    expect(decodeWork(sim.query({ work: { unit: 0 } }), sim.info())).toMatchObject({
      mending: true,
    });
    sim.step(600);
    expect(listed()).toEqual([]);
  });

  test("everyone shows what their unit was told to do", async () => {
    const sim = await loaded();
    const orders = () => Array.from(decodeSnapshot(sim.snapshot()).packed, orderIn);
    const [none, move, attack] = [Order.None, Order.Move, Order.Attack];
    expect(orders()).toEqual([none, none, none, none]);
    sim.command(1, { move: { units: [1], to_cm: [9000, 7000] } });
    sim.step(2);
    expect(orders()).toEqual([none, move, move, move]);
    sim.command(1, { attack: { units: [1], target: 0 } });
    sim.step(2);
    expect(orders()).toEqual([none, attack, attack, attack]);
    sim.command(1, { stop: { units: [1] } });
    sim.step(2);
    expect(orders()).toEqual([none, none, none, none]);
  });

  test("a battle tells of all its waves, and whose the post is", async () => {
    expect(decodeBattle((await loaded()).query("battle"))).toBeUndefined();
    const sim = await SimModule.create(wasm);
    const enemies = (...at: [number, number][]) =>
      at.map((at_cm) => ({ player: 1, kind: "squad", at_cm }));
    const scenario = {
      name: "w",
      seed: 1,
      ticks: 1,
      map: { size_m: 96 },
      hold: { player: 0, at_cm: [4800, 8000], radius_cm: 1000, seconds: 20 },
      waves: [
        { tick: 401, units: enemies([2000, 1000], [4000, 1000]) },
        { tick: 1001, units: enemies([3000, 1000]) },
      ],
      units: [{ player: 0, kind: "squad", at_cm: [4800, 8000] }],
    };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    sim.step(1);
    expect(decodeBattle(sim.query("battle"))).toEqual({
      outcome: undefined,
      overrun: 0,
      post: "ours",
      waves: 2,
      coming: 2,
      until: [20, 50],
      units: [{ kind: 1, count: 2 }],
    });
  });

  test("a fight shows up as shots, wounds, fear and deaths", async () => {
    const sim = await SimModule.create(wasm);
    const units = [
      { player: 0, kind: "squad", at_cm: [5000, 3000] },
      { player: 1, kind: "squad", at_cm: [5000, 5500] },
    ];
    const fight = { name: "f", seed: 1, ticks: 1, map: { size_m: 96 }, units };
    sim.load(TEST_DATA, JSON.stringify(fight));
    sim.step(15);
    const [line] = decodeLinesOfFire(sim.query("lines_of_fire"));
    expect(line).toMatchObject({ owner: 0, protection: 0 });
    expect((line?.to[1] ?? 0) - (line?.from[1] ?? 0)).toBeGreaterThan(20);

    const events: BattleEvent[] = [];
    let [weakest, most] = [100, 0];
    for (let i = 0; i < 300; i++) {
      sim.step(2);
      const now = decodeSnapshot(sim.snapshot());
      events.push(...now.events);
      for (const state of now.state) {
        weakest = Math.min(weakest, healthIn(state));
        most = Math.max(most, suppressionIn(state));
        expect(weaponIn(state)).toBe(1);
      }
    }
    expect(weakest).toBeLessThan(100);
    expect(most).toBeGreaterThan(0);
    const shot = events.find((event) => event.type === "shot");
    expect(shot).toMatchObject({ weapon: 1 });
    expect(Math.abs((shot?.x ?? 0) - 50)).toBeLessThan(4);
    // Every tick is there, not only those that a snapshot was taken after.
    expect(new Set(events.map(({ tick }) => tick % 2)).size).toBe(2);
    const dead = events.filter((event) => event.type === "death");
    expect(dead.length).toBeGreaterThanOrEqual(3);
    expect(dead[0]).toMatchObject({ kind: 1, weapon: 1 });
  });

  test("places tell where soldiers would stand, and how safe that is", async () => {
    const sim = await loaded();
    const ask = (player: number, units: number[]) =>
      decodePlaces(sim.query({ places: { player, units, to_cm: [8000, 7000] } }));
    const places = ask(1, [1]);
    expect(places).toHaveLength(3);
    for (const { x, z, value } of places) {
      expect(Math.hypot(x - 80, z - 70)).toBeLessThan(4);
      expect(value).toBe(0);
    }
    expect(ask(0, [0])).toMatchObject([{ value: -1 }]);
    expect(ask(0, [1])).toEqual([]);
    expect(decodeWorth(sim.query("claims"))).toHaveLength(4);
  });

  test("a place says who takes it, and which way their gun is set up there", () => {
    const words = new Int32Array([8050, 7000, 60, 12, 100, 0, 1, 8150, 7000, 40, 13, 0, 0, 0]);
    expect(decodePlaces(words.buffer)).toEqual([
      { x: 80.5, z: 70, value: 60, who: 12, gun: Math.PI / 2, rests: true },
      { x: 81.5, z: 70, value: 40, who: 13, gun: undefined, rests: false },
    ]);
  });

  test("told which way to look, they line up across it, as the preview says", async () => {
    const sim = await loaded();
    const order = {
      units: [1],
      to_cm: [8000, 7000] as [number, number],
      towards_cm: [9000, 7000] as [number, number],
    };
    const places = decodePlaces(sim.query({ places: { player: 1, ...order } }));
    const across = places.map(({ z }) => z).sort((a, b) => a - b);
    expect((across[2] ?? 0) - (across[0] ?? 0)).toBeGreaterThan(2.3);
    for (const { x } of places) expect(Math.abs(x - 80)).toBeLessThan(0.6);

    sim.command(1, { move: order });
    sim.step(600);
    const now = decodeSnapshot(sim.snapshot());
    const squad = Array.from(now.unitIds, (unit, i) => ({ unit, i })).filter(
      ({ unit }) => unit === 1,
    );
    expect(squad).toHaveLength(3);
    for (const { i } of squad) {
      expect(now.facingXOf(i)).toBeGreaterThan(0.99);
      const near = places.map(({ x, z }) => Math.hypot(x - now.xOf(i), z - now.zOf(i)));
      expect(Math.min(...near)).toBeLessThan(0.3);
    }
    expect(sim.replay()).toContain('"towards_cm":[9000,7000]');
  });

  test("a structure shows where it stands, how far it has come and who is inside", async () => {
    const sim = await SimModule.create(wasm);
    const units = [
      { player: 0, kind: "sappers", at_cm: [5000, 5500] },
      { player: 0, kind: "squad", at_cm: [6000, 5500] },
    ];
    // The others have nobody here who could see the squad.
    const scenario = { name: "b", seed: 1, ticks: 1, map: { size_m: 96 }, fog: false, units };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    const site = { kind: "hut", at_cm: [5000, 4500], towards_cm: [9000, 4500] } as const;
    const preview = (at_cm: [number, number], player = 0) =>
      decodeSite(sim.query({ site_preview: { ...site, player, at_cm, towards_cm: [9000, 4500] } }));
    expect(preview([5000, 4500])).toEqual({ fits: true, floor: 0, obstacle: undefined });
    expect(preview([100, 4500]).fits).toBe(false);
    // The squad makes way for its own side, but not for others.
    const kind = sim.info().unit_kinds.findIndex(({ name }) => name === "squad");
    expect(preview([6000, 5500])).toMatchObject({ fits: true, obstacle: { why: "leaves", kind } });
    expect(preview([6000, 5500], 1)).toMatchObject({
      fits: false,
      obstacle: { why: "enemy", kind },
    });

    const before = decodeSnapshot(sim.snapshot()).structureChanges;
    sim.command(0, {
      build: { units: [0], ...site, at_cm: [5000, 4500], towards_cm: [9000, 4500] },
    });
    sim.step(100);
    const working = decodeSnapshot(sim.snapshot());
    expect(working.structureChanges).toBeGreaterThan(before);
    expect(isWorking(working.packed[0] ?? 0)).toBe(true);
    const [plan] = decodeStructures(sim.query("structures"));
    expect(plan).toMatchObject({ id: 0, owner: 0, kind: 0, x: 50, z: 45, floor: 0 });
    expect(plan).toMatchObject({ finished: false, garrison: undefined, inside: 0 });
    expect(plan?.heading).toBeCloseTo(Math.PI / 2);
    expect(plan?.health).toBeGreaterThan(5);
    expect(plan?.health).toBeLessThan(60);
    expect(decodeWork(sim.query({ work: { unit: 0 } }), sim.info())).toMatchObject({
      builds: "hut",
      percent: plan?.health,
    });

    sim.step(400);
    sim.command(0, { enter: { units: [1], structure: 0 } });
    sim.step(200);
    expect(decodeStructures(sim.query("structures"))).toMatchObject([
      { finished: true, health: 100, garrison: 1, inside: 3 },
    ]);
    const { packed, unitIds } = decodeSnapshot(sim.snapshot());
    expect(Array.from(packed, isInside)).toEqual(Array.from(unitIds, (unit) => unit === 1));
  });

  test("engineers who repair a vehicle say which kind and how far they are", async () => {
    const sim = await SimModule.create(wasm);
    const units = [
      { player: 0, kind: "sappers", at_cm: [5000, 8000] },
      { player: 0, kind: "truck", at_cm: [5000, 7000] },
      { player: 1, kind: "squad", at_cm: [5000, 3000] },
    ];
    const scenario = { name: "r", seed: 1, ticks: 1, map: { size_m: 96 }, fog: false, units };
    sim.load(TEST_DATA, JSON.stringify(scenario));
    const mend: Action = { mend: { units: [0], target: 1 } };
    sim.command(0, mend);
    sim.step(2);
    const order = () => orderIn(decodeSnapshot(sim.snapshot()).packed[0] ?? 0);
    expect(order(), "it is whole").toBe(Order.None);
    sim.step(100);
    sim.command(0, mend);
    sim.step(2);
    expect(order()).toBe(Order.Mend);
    const work = decodeWork(sim.query({ work: { unit: 0 } }), sim.info());
    expect(work).toMatchObject({ builds: "truck", another: false, waits: undefined });
    expect(work?.percent).toBeLessThan(100);
    expect(work?.percent).toBeGreaterThan(0);
  });

  test("those who clear a structure show what they do, and what they throw", async () => {
    const sim = await SimModule.create(wasm);
    const kinds = JSON.parse(TEST_FILES.units);
    kinds.squad.clears = {
      ...{ least_inside: 2, hit_percent: 60, hit_back_percent: 45 },
      ...{ walls_percent: 50, frame_percent: 75, reload_percent: 50, surprise_ms: 900 },
    };
    kinds.squad.grenades = {
      ...{ weapon: "mortar", wait_s: 45, fuse_ms: 1500, notice_ms: 300, least: 3, crowd: 5 },
      inside: {
        ...{ fuse_ms: 2000, damage: 10, damage_spread: 5 },
        ...{ suppression: 100, daze_ms: 1000 },
      },
    };
    const units = [
      { player: 0, kind: "squad", at_cm: [5000, 5500] },
      { player: 1, kind: "squad", at_cm: [5000, 7000] },
    ];
    const structures = [
      { player: 0, kind: "hut", at_cm: [5000, 5000], towards_cm: [5000, 0] as const },
    ];
    const scenario = { name: "b", seed: 1, ticks: 1, map: { size_m: 96 }, fog: false };
    const data = joinData({ ...TEST_FILES, units: JSON.stringify(kinds) });
    sim.load(data, JSON.stringify({ ...scenario, units, structures }));
    sim.command(0, { enter: { units: [0], structure: 0 } });
    sim.step(200);
    sim.command(1, { attack: { units: [1], target: 0 } });
    const [events, roles]: [BattleEvent[], Set<Role>] = [[], new Set()];
    let dazed = 0;
    for (let i = 0; i < 300; i++) {
      sim.step(1);
      const now = decodeSnapshot(sim.snapshot());
      events.push(...now.events);
      for (const packed of now.packed) {
        const role = roleIn(packed);
        if (role !== Role.None) expect(ownerIn(packed)).toBe(1);
        if (role === Role.Inside) expect(isInside(packed)).toBe(true);
        roles.add(role);
      }
      now.state.forEach((state, k) => {
        if (!isDazed(state)) return;
        dazed++;
        expect(ownerIn(now.packed[k] ?? 0)).toBe(0);
        expect(healthIn(state)).toBeLessThanOrEqual(100);
      });
    }
    expect(roles).toContain(Role.Beside);
    expect(roles).toContain(Role.Inside);
    const [toss, burst] = ["throw", "burst"].map((type) => events.find((e) => e.type === type));
    expect(toss).toMatchObject({ what: Thrown.Inside, seconds: 0.9, bursts: 2 });
    // From behind it, to the inside.
    expect(toss?.z).toBeGreaterThan(51);
    if (toss?.type === "throw") expect(Math.abs(toss.toZ - 50)).toBeLessThan(2.5);
    expect(burst).toMatchObject({ structure: 0, tick: (toss?.tick ?? 0) + 40 });
    expect(dazed).toBeGreaterThan(20);
  });

  test("a grenade is an order, and what comes of it is told before and afterwards", async () => {
    const sim = await SimModule.create(wasm);
    const kinds = JSON.parse(TEST_FILES.units);
    const weapons = JSON.parse(TEST_FILES.weapons);
    kinds.squad.grenades = {
      ...{ weapon: "grenade", wait_s: 45, fuse_ms: 1500, notice_ms: 300, least: 3, crowd: 5 },
      inside: { fuse_ms: 2000, damage: 10, damage_spread: 5, suppression: 100, daze_ms: 1000 },
    };
    weapons.grenade = {
      ...{ range_cm: 2500, near_percent: 100, far_percent: 100, reload_ms: 1000 },
      ...{ damage: 100, penetration: 4, suppression: 250 },
      blast: { radius_cm: 300, crater_radius_cm: 0, crater_depth_cm: 0, cover_percent: 60 },
      lob: { shell_cm_s: 1600, scatter_cm: 0 },
    };
    const files = { units: JSON.stringify(kinds), weapons: JSON.stringify(weapons) };
    const units = [
      { player: 0, kind: "squad", at_cm: [5000, 5000] },
      { player: 0, kind: "squad", at_cm: [2000, 5000] },
    ];
    const scenario = { name: "b", seed: 1, ticks: 1, map: { size_m: 96 }, fog: false, units };
    sim.load(joinData({ ...TEST_FILES, ...files }), JSON.stringify(scenario));
    const { unit_kinds, weapons: all } = sim.info();
    const squad = unit_kinds.find(({ name }) => name === "squad");
    expect(squad?.grenades).toEqual({ range_cm: 2500, blast_cm: 300, wait_s: 45 });
    const plan = (at_cm: [number, number]) => {
      const about = { what: "grenade" as const, player: 0, units: [0, 1], at_cm };
      return decodePlan(sim.query({ throw_at: about }));
    };
    expect(plan([5000, 7000])).toMatchObject({ unit: 0, ready: "ready", reach: 25 });
    expect(plan([5000, 7000])?.places).toEqual([{ x: 50, z: 70, wide: 3 }]);
    expect(plan([9000, 9000])?.ready).toBe("too-far");
    expect(plan([5000, 5100])?.ready).toBe("own-side");
    sim.command(0, { grenade: { units: [0, 1], at_cm: [5000, 7000] } });
    const events: BattleEvent[] = [];
    for (let i = 0; i < 80; i++) {
      sim.step(1);
      events.push(...decodeSnapshot(sim.snapshot()).events);
    }
    const [thrown, blast] = ["throw", "blast"].map((type) => events.find((e) => e.type === type));
    if (thrown?.type !== "throw" || !blast) throw new Error("nobody has thrown it");
    expect(thrown).toMatchObject({ what: Thrown.Grenade, toX: 50, toZ: 70 });
    expect(all[thrown.weapon]?.name).toBe("grenade");
    expect(thrown.bursts - thrown.seconds).toBeCloseTo(1.5);
    expect(blast.tick - thrown.tick).toBe(Math.round(thrown.bursts * 20));
    const waits = decodeWaits(sim.query({ throw_waits: { what: "grenade", units: [0, 1] } }));
    expect(waits).toEqual([
      { unit: 0, left: expect.closeTo(41, 0), all: 45 },
      { unit: 1, left: 0, all: 45 },
    ]);
    // Afterwards it is one of their orders. They wait a while for the others to go.
    sim.command(0, { move: { units: [1], to_cm: [3500, 5000] } });
    sim.command(0, { grenade: { units: [1], at_cm: [5000, 5000], queue: true } });
    const orders = new Set<Order>();
    for (let i = 0; i < 200; i++) {
      sim.step(1);
      const now = decodeSnapshot(sim.snapshot());
      now.packed.forEach((packed, k) => {
        if (now.unitIds[k] === 1) orders.add(orderIn(packed));
      });
    }
    expect(orders).toContain(Order.Grenade);
  });

  test("a structure with a gun says what it is good for, and its shots say whose they are", async () => {
    const sim = await SimModule.create(wasm);
    const structures = JSON.parse(TEST_FILES.structures);
    structures.hut.gun = { weapon: "rifle", from_cm: [50, 100, 250] };
    const scenario = {
      ...{ name: "g", seed: 1, ticks: 1, map: { size_m: 96 }, fog: false },
      structures: [{ player: 0, kind: "hut", at_cm: [5000, 4000], towards_cm: [5000, 9000] }],
      units: [{ player: 1, kind: "truck", at_cm: [5000, 6000] }],
    };
    const data = joinData({ ...TEST_FILES, structures: JSON.stringify(structures) });
    sim.load(data, JSON.stringify(scenario));
    const { structures: kinds, targets, weapons } = sim.info();
    const gun = kinds[0]?.gun;
    expect(weapons[gun?.weapon ?? -1]?.name).toBe("rifle");
    expect(gun?.at_cm).toEqual([50, 100, 250]);
    // One for each target, and there is nothing to say about walls.
    expect(gun?.harms).toHaveLength(targets.length);
    expect(gun?.harms[0]).toBe("well");
    expect(gun?.harms.at(-1)).toBeNull();
    sim.step(100);
    const { events } = decodeSnapshot(sim.snapshot());
    const shot = events.find((event) => event.type === "shot");
    expect(shot).toMatchObject({ structure: 0, entity: -1, weapon: gun?.weapon });
    // It faces south, so what is to its right is in the west.
    expect(shot?.x).toBeCloseTo(49.5, 1);
    expect(shot?.z).toBeCloseTo(41, 1);
  });

  test("a seed above 2^53 survives the crossing", async () => {
    const seed = 2n ** 63n + 1n;
    expect((await loaded(seed)).hash()).not.toBe((await loaded(seed + 1n)).hash());
  });

  test("bad input is reported with the reason", async () => {
    const sim = await SimModule.create(wasm);
    expect(() => sim.load(TEST_DATA, '{"name": 5}')).toThrow(/scenario/);
  });

  test('a panic surfaces its message instead of a bare "unreachable"', async () => {
    const sim = await SimModule.create(wasm);
    expect(() => sim.step(1)).toThrow(/no scenario loaded/);
  });
});
