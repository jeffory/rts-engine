import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { type BattleInfo, joinData, type MatchSide, SimModule } from "../sim/module.ts";
import { TEST_FILES } from "../testing.ts";
import { answersTo, factsOf, gunRows, type Row, rowsOf, whoCan } from "./knowledge.ts";

type Files = Partial<Record<string, Record<string, object>>>;

/** What the simulation says about some kinds, with a gun that has to be set up, a mortar and blades. */
async function ask(change: (files: Files) => void = () => {}): Promise<BattleInfo> {
  const wasm = readFileSync(new URL("../../generated/sim.wasm", import.meta.url));
  const sim = await SimModule.create(new Uint8Array(wasm));
  const files = Object.fromEntries(
    Object.entries(TEST_FILES).map(([name, text]) => [name, JSON.parse(text)]),
  );
  const { squad, truck } = files.units;
  files.weapons.blades = { ...files.weapons.rifle, range_cm: 170, melee: true };
  // Nobody is much better than anybody else at soldiers.
  files.weapons.mortar.damage = 40;
  files.weapons.cannon = { ...files.weapons.rifle, range_cm: 7000, penetration: 80, damage: 200 };
  Object.assign(files.units, {
    gun_team: {
      ...squad,
      weapons: [
        ["support_gun", 1],
        ["rifle", 2],
      ],
    },
    mortar_team: {
      ...squad,
      weapons: [
        ["mortar", 1],
        ["rifle", 2],
      ],
    },
    beast_pack: {
      ...squad,
      uses_cover: false,
      suppressible: false,
      members: 6,
      health: 50,
      charges_cm: 2600,
      learns: false,
      weapons: [["blades", 6]],
    },
    stormers: {
      ...squad,
      assaults: {
        odds_percent: 250,
        close_odds_percent: 150,
        close_cm: 2500,
        low_percent: 50,
        gun_counts: 12,
      },
    },
    tank: {
      ...truck,
      armour: 45,
      side_armour: 38,
      back_armour: 15,
      sees_cm: 5000,
      weapons: [["cannon", 1]],
    },
  });
  change(files);
  const data = Object.entries(files).map(([name, some]) => [name, JSON.stringify(some)]);
  const scenario = { name: "x", seed: 1, ticks: 10, map: { size_m: 64 }, units: [] };
  sim.load(joinData(Object.fromEntries(data)), JSON.stringify(scenario));
  return sim.info();
}

let info: BattleInfo;
beforeAll(async () => {
  info = await ask();
});
const kind = (name: string, from = info) => from.unit_kinds.findIndex((kind) => kind.name === name);
const said = (rows: readonly Row[]) =>
  rows.map(
    ({ says, all }) =>
      `${says}: ${all.map(({ name, note }) => [name, note].filter(Boolean).join(" ")).join(", ")}`,
  );

describe("what a card says about a kind", () => {
  test("has every distance with whose it is, and what is too close", () => {
    expect(factsOf(kind("mortar_team"), info).reaches).toEqual([
      { from: 15, to: 90, words: "1 mortar" },
      { from: 0, to: 50, words: "2 rifles" },
    ]);
    // Of a vehicle there is only one.
    expect(factsOf(kind("tank"), info).reaches).toEqual([{ from: 0, to: 70, words: "cannon" }]);
    expect(factsOf(kind("mortar_team"), info).sees).toBe(65);
  });

  test("tells what the player has to know to use it", () => {
    const notes = (name: string) => factsOf(kind(name), info).notes;
    expect(notes("squad")).toEqual([]);
    const grenades = { range_cm: 2500, blast_cm: 300, wait_s: 45 };
    const armed = info.unit_kinds.map((unit) => ({ ...unit, grenades }));
    expect(factsOf(kind("squad"), { ...info, unit_kinds: armed }).notes).toEqual([
      "Throws a grenade up to 25 m, one every 45 s",
    ]);
    expect(notes("gun_team")).toEqual(["Takes 2 s to set up after every move, then covers 90°"]);
    expect(notes("weapon_team")).toEqual([
      "Takes 2 s to set up after every move, then covers 90°",
      "Takes 2 times as long to reload without its wagon",
    ]);
    expect(notes("mortar_team")).toEqual(["Fires over walls at whatever others see"]);
    const flying = info.unit_kinds.map((unit) => ({ ...unit, movement: "fly" }));
    expect(factsOf(kind("mortar_team"), { ...info, unit_kinds: flying }).notes).toEqual([
      "Has to be right above whoever it attacks",
    ]);
    expect(notes("beast_pack")).toEqual([
      "Has to be right beside whoever it attacks",
      "Goes after whoever comes within 26 m",
    ]);
    const picky = info.unit_kinds.map((unit) => ({ ...unit, picks_harmless: true }));
    expect(factsOf(kind("beast_pack"), { ...info, unit_kinds: picky }).notes).toContain(
      "Goes after whoever comes within 26 m, first those who can hardly hurt it",
    );
    expect(notes("tank")).toEqual([
      "Shoots further than it sees, so others have to spot for it",
      "Armour 45 in front, 38 at the sides, 15 at the back",
    ]);
    expect(notes("truck")).toEqual(["Armour 5 on all sides"]);
    expect(notes("stormers")).toEqual([
      "Charges into the trench that it attacks once there are 2.5 for each defender. " +
        "Those under heavy fire count 50 %",
    ]);
  });

  test("tells what its blade is for and what its gun does, if a machine has both", async () => {
    const both = await ask(({ units, weapons }) => {
      Object.assign(weapons ?? {}, { cutter: { ...weapons?.blades } });
      Object.assign(units?.tank ?? {}, {
        weapons: [["cutter", 1]],
        side_weapon: "cannon",
        turret_deg_s: 50,
      });
    });
    expect(factsOf(kind("tank", both), both).notes).toContain(
      "Has to be right beside whoever its cutter is for. Its cannon fires on the way",
    );
  });

  test("names all soldiers together, and whoever is not like them on their own", async () => {
    expect(said(rowsOf(kind("squad"), info))).toEqual([
      "Strong against: Soldiers, Beast packs",
      "Weak against: Trucks, Tanks only from behind, Huts only up close",
      "Beware of: Beast packs, Mortar teams, Tanks",
    ]);
    const tough = await ask(({ units }) => Object.assign(units?.mortar_team ?? {}, { armour: 6 }));
    const [strong] = rowsOf(kind("squad", tough), tough);
    expect(strong?.all.map(({ name }) => name)).toContain("Mortar teams");
    expect(strong?.all.map(({ name }) => name)).not.toContain("Soldiers");
  });

  test("warns of the quickest three at most, and only of those who do well", () => {
    const beware = (name: string) =>
      rowsOf(kind(name), info).find(({ level }) => level === "beware")?.all;
    expect(beware("squad")).toHaveLength(3);
    expect(beware("tank")?.map(({ name }) => name)).toEqual(["Tanks"]);
  });

  test("leaves out what there is nothing to say about", () => {
    const levels = rowsOf(kind("truck"), info).map(({ level }) => level);
    expect(levels).toEqual(["nothing", "beware"]);
  });
});

test("a building that shoots is good against whatever its weapon gets through", async () => {
  const armed = await ask(({ structures }) => {
    Object.assign(structures?.hut ?? {}, { gun: { weapon: "rifle", from_cm: [0, 0, 200] } });
  });
  expect(said(gunRows(0, armed))).toEqual([
    "Strong against: Soldiers, Beast packs, Trucks",
    "Useless against: Tanks",
  ]);
  expect(gunRows(0, info)).toEqual([]);
});

describe("what to do about those who come", () => {
  const mine = (...names: string[]) => new Set(names.map((name) => kind(name)));

  test("only the player's own units are named", () => {
    expect(said(answersTo(kind("tank"), mine("squad", "tank", "gun_team"), info))).toEqual([
      "Stopped by: Tanks",
    ]);
    expect(said(answersTo(kind("tank"), mine("truck", "tank"), info))).toEqual([
      "Stopped by: Tanks",
      "Useless: Trucks",
    ]);
  });

  test("everybody who is good at it is named, the quickest first", () => {
    const by = info.targets.find(({ kinds }) => kinds.includes(kind("squad")))?.by ?? [];
    const good = by.filter(({ effect }) => effect === "well").map((one) => one.kind);
    expect(good.length).toBeGreaterThan(3);
    const [first] = answersTo(kind("squad"), new Set(info.unit_kinds.keys()), info);
    expect(first?.all.map(({ picture }) => picture)).toEqual(
      good.map((one) => ({ kind: info.unit_kinds[one]?.name })),
    );
  });

  test("it says so if none of them is any good", () => {
    const [only] = answersTo(kind("tank"), mine("squad"), info);
    expect(only).toMatchObject({ level: "alarm", says: "Stopped by" });
    expect(only?.all).toEqual([]);
  });
});

describe("in a match", () => {
  /** The player has squads, and the other side has these. */
  const against = (names: string[], structures: string[] = []): BattleInfo["skirmish"] => {
    const side = (player: number, units: string[], builds: string[]): MatchSide => ({
      player,
      side: "",
      about: "",
      computer: player > 0,
      base_cm: [0, 0],
      main: info.structures.findIndex(({ name }) => name === "shed"),
      most_heads: 0,
      builds: builds.map((name) => ({
        structure: info.structures.findIndex((one) => one.name === name),
        supplies: 1,
        needs: [],
      })),
      trains: [
        {
          structure: 0,
          units: units.map((name) => ({
            ...{ unit: kind(name), supplies: 1, seconds: 1, count: 1, most: null },
            needs: [],
          })),
        },
      ],
    });
    const sides = [side(0, ["squad"], ["hut"]), side(1, names, structures)];
    return { sides, points: [], radius_cm: 0, take_s: 0, most_queued: 0 };
  };

  test("a card names only whom the other side can have", () => {
    const squad = (skirmish: BattleInfo["skirmish"]) =>
      said(rowsOf(kind("squad"), { ...info, skirmish }));
    expect(squad(against(["beast_pack"]))).toEqual([
      "Strong against: Beast packs",
      "Beware of: Beast packs",
    ]);
    // With the beasts, who are the quickest, out of the way there is room for a third.
    expect(squad(against(["squad", "mortar_team", "gun_team", "tank"], ["hut"]))).toEqual([
      "Strong against: Soldiers",
      "Weak against: Tanks only from behind, Huts only up close",
      "Beware of: Mortar teams, Tanks, Squads",
    ]);
  });

  test("those who only come in a match are on no card of another battle", () => {
    const unit_kinds = info.unit_kinds.map((one) =>
      one.name === "tank" ? { ...one, only_in_matches: true } : one,
    );
    const named = (skirmish: BattleInfo["skirmish"]) =>
      rowsOf(kind("squad"), { ...info, unit_kinds, skirmish }).flatMap(({ all }) =>
        all.map(({ name }) => name),
      );
    expect(named(against(["tank"]))).toContain("Tanks");
    expect(named(null)).not.toContain("Tanks");
  });
});

test("who can carry out an order is told by their names", () => {
  const can = (...names: string[]) => whoCan(names.map((name) => ({ name })));
  expect(can("engineer_squad")).toBe("Only engineer squads can do this");
  expect(can("heavy_vehicle", "mole", "truck")).toBe("Only tanks, moles and trucks can do this");
  expect(can()).toBe("Nobody can do this");
});
