import { describe, expect, test } from "vitest";
import type { UnitKind } from "../sim/module.ts";
import { Kept, type Tended } from "../sim/refuge.ts";
import { Gun, Order, Role, type Snapshot } from "../sim/snapshot.ts";
import {
  aboutHolding,
  aboutWaiting,
  arrange,
  bestOf,
  companionOf,
  doing,
  nextArmy,
  nextIdle,
  nextKind,
  plightOf,
  Roster,
  summarise,
  type UnitState,
} from "./roster.ts";

const kind = (name: string, members: number, works = false): UnitKind => ({
  name,
  about: "",
  members,
  sees_m: 65,
  charges_cm: 0,
  assault_percent: 0,
  assault_low_percent: 100,
  learns: true,
  armour: [0, 0, 0],
  weapons: [],
  radius_cm: 40,
  digs: works,
  repairs: works,
  steers: false,
  can_build: works,
  used_up: false,
  only_in_matches: false,
  movement: "foot",
  falls_back: true,
  answers_fire: false,
  can_garrison: true,
  uses_cover: true,
  fires_at_places: false,
  smoke: false,
  grenades: null,
  companion: null,
  unfed_reload_percent: 100,
});
const KINDS = [
  kind("rifle_squad", 4),
  kind("engineer_squad", 2, true),
  { ...kind("heavy_vehicle", 1), steers: true },
  { ...kind("machine_gun_squad", 2), companion: 4 },
  kind("ammo_drone", 1),
];

interface Member {
  id: number;
  unit: number;
  kind?: number;
  /** The kind that it is itself, if it only goes along. */
  own?: number;
  at?: [x: number, z: number];
  health?: number;
  fear?: number;
  flags?: number;
  role?: Role;
  order?: Order;
  gun?: Gun;
  resting?: boolean;
}

const FLAG = { working: 1, pinned: 4, target: 8, inside: 16 };

function snapshot(
  members: readonly Member[],
  tick = 1,
  learned: Snapshot["learned"] = new Map(),
): Snapshot {
  const column = (of: (m: Member) => number) => Int32Array.from(members, of);
  return {
    tick,
    learned,
    count: members.length,
    ids: column(({ id }) => id),
    unitIds: column(({ unit }) => unit),
    packed: column(
      ({ kind = 0, own = -1, flags = 0, role = Role.None, order = Order.None }) =>
        kind |
        ((own + 1) << 8) |
        (role << 21) |
        ((order & 16) << 16) |
        (((order >> 3) & 1) << 23) |
        (flags << 24) |
        ((order & 7) << 29),
    ),
    state: column(
      ({ health = 100, fear = 0, resting = false, gun = Gun.packed }) =>
        health | (fear << 8) | (Number(resting) << 15) | (gun << 30),
    ),
    xOf: (i: number) => members[i]?.at?.[0] ?? 0,
    zOf: (i: number) => members[i]?.at?.[1] ?? 0,
  } as Snapshot;
}

/** A roster that has seen these, one snapshot after the other. */
function seen(...snapshots: Snapshot[]): Roster {
  const roster = new Roster();
  snapshots.forEach((shot, i) => {
    roster.update(shot, KINDS, i * 100);
  });
  return roster;
}

describe("the roster", () => {
  test("a unit is in the middle of its members", () => {
    const roster = seen(
      snapshot([{ id: 1, unit: 3, at: [90, 90] }]),
      snapshot([
        { id: 1, unit: 3, at: [10, 40] },
        { id: 2, unit: 3, at: [20, 60] },
      ]),
    );
    expect(roster.units.get(3)).toMatchObject({ x: 15, z: 50 });
  });

  test("those who clear a structure do not hold it", () => {
    const at = (role: Role) =>
      seen(snapshot([{ id: 1, unit: 3, flags: FLAG.inside, role }])).units.get(3);
    expect(at(Role.Inside)).toMatchObject({ inside: false, clears: true });
    expect(at(Role.None)).toMatchObject({ inside: true, clears: false });
  });

  test("knows where those are who have not gone into a tunnel yet", () => {
    const kinds = [{ ...kind("carver_pack", 3), can_garrison: false }];
    const above = (gone: number) => {
      const roster = new Roster();
      const members = [10, 14, 90].map((x, i): Member => {
        const flags = i >= 3 - gone ? FLAG.inside : 0;
        return { id: i + 1, unit: 3, at: [x, 50], flags };
      });
      roster.update(snapshot(members), kinds, 0);
      return roster.units.get(3)?.above;
    };
    expect(above(0)).toEqual({ x: 38, z: 50, people: 3 });
    expect(above(1)).toEqual({ x: 12, z: 50, people: 2 });
    expect(above(3)).toMatchObject({ people: 0 });
  });

  test("lists the health of everyone alive, best first", () => {
    const roster = seen(
      snapshot([
        { id: 0, unit: 3, health: 40 },
        { id: 1, unit: 3, health: 100 },
        { id: 2, unit: 5, kind: 2, health: 64 },
      ]),
    );
    expect(roster.units.get(3)?.health).toEqual([100, 40]);
    expect(roster.units.get(5)).toMatchObject({ kind: 2, owner: 0, health: [64] });
  });

  test("what goes along with a unit is not one of its people", () => {
    const team = [
      { id: 0, unit: 3, kind: 3, health: 40, at: [10, 10] },
      { id: 1, unit: 3, kind: 3, at: [20, 10] },
      { id: 2, unit: 3, kind: 3, own: 4, health: 70, at: [90, 90] },
    ] satisfies Member[];
    const roster = seen(snapshot(team));
    expect(roster.units.get(3)).toMatchObject({
      kind: 3,
      health: [100, 40],
      companion: 70,
      x: 15,
      z: 10,
    });
    // Of a team that has lost its drone, both people are well.
    roster.update(snapshot(team.slice(0, 2)), KINDS, 100);
    expect(roster.units.get(3)).toMatchObject({ health: [100, 40], companion: undefined });
    // Of an enemy, sometimes nothing else can be seen.
    roster.update(snapshot(team.slice(2)), KINDS, 200);
    expect(roster.units.get(3)).toMatchObject({ health: [], companion: 70, x: 90, z: 90 });
  });

  test("tells what goes along with a unit, and that it was lost", () => {
    const [person, drone] = [
      { id: 0, unit: 3, kind: 3 },
      { id: 1, unit: 3, kind: 3, own: 4, health: 70 },
    ];
    const of = (...members: Member[]) => {
      const state = seen(snapshot(members)).units.values().next().value;
      return state && companionOf(state, KINDS);
    };
    expect(of(person, drone)).toEqual({ name: "ammo_drone", health: 70 });
    expect(of(person)).toEqual({ name: "ammo_drone", health: 0 });
    expect(of({ id: 0, unit: 3 })).toBeUndefined();
  });

  test("knows what a unit has learned", () => {
    const [members, trained] = [[{ id: 0, unit: 3 }], { level: 1, percent: 40 }];
    const roster = seen(snapshot(members));
    expect(roster.units.get(3)?.learned).toBeUndefined();
    roster.update(snapshot(members, 2, new Map([[3, trained]])), KINDS, 100);
    expect(roster.units.get(3)?.learned).toEqual(trained);
    roster.update(snapshot(members, 3), KINDS, 200);
    expect(roster.units.get(3)?.learned).toBeUndefined();
  });

  test("forgets those who are gone", () => {
    const roster = seen(snapshot([{ id: 0, unit: 3 }]), snapshot([{ id: 7, unit: 4 }]));
    expect([...roster.units.keys()]).toEqual([4]);
  });

  test("knows who is under fire: whoever is frightened or has just lost health", () => {
    const calm = [
      { id: 0, unit: 0 },
      { id: 1, unit: 1, kind: 2 },
      { id: 2, unit: 2 },
    ];
    const hit = [{ id: 0, unit: 0, fear: 3 }, { id: 1, unit: 1, kind: 2, health: 90 }, calm[2]];
    const roster = seen(snapshot(calm), snapshot(hit as Member[]));
    const struck = [...roster.units.values()].map((unit) => unit.struck);
    expect(struck).toEqual([true, true, false]);
  });

  test("nobody is under fire because of the battle before, as ids and time begin again", () => {
    const roster = new Roster();
    const [whole, hurt] = [100, 60].map((health) => snapshot([{ id: 0, unit: 0, health }]));
    roster.update(whole as Snapshot, KINDS, 600_000);
    roster.update(hurt as Snapshot, KINDS, 600_100);
    expect(roster.units.get(0)?.struck).toBe(true);
    roster.clear();
    // Here somebody begins with less health than the one before had.
    const wounded = snapshot([{ id: 0, unit: 0, health: 50 }]);
    for (const now of [0, 60_000, 599_000]) {
      roster.update(wounded, KINDS, now);
      expect(roster.units.get(0)?.struck).toBe(false);
    }
  });

  test("knows who has a gun set up, and what to say about them", () => {
    const guns = [Gun.packed, Gun.settingUp, Gun.ready, Gun.packingUp];
    const roster = seen(snapshot(guns.map((gun, i) => ({ id: i, unit: i, gun }))));
    expect(roster.atGuns([0, 1, 2, 3])).toEqual([1, 2]);
    expect(roster.atGuns([0, 2, 9])).toEqual([2]);
    expect(aboutHolding([4, 5], [], false)).toBe("2 of them in trenches. G leaves those out");
    expect(aboutHolding([], [1], true)).toBe("1 at guns left out. G takes them too");
    expect(aboutHolding([1, 4], [1], false)).toBe("2 of them in trenches. G leaves those out");
    // Some are both.
    expect(aboutHolding([1, 4, 5], [1, 2], false)).toBe(
      "4 of them in trenches or at guns. G leaves those out",
    );
    expect(aboutHolding([], [], false)).toBe("");
  });

  test("those who stand still for others of their group say so, however many are selected", () => {
    const roster = seen(
      snapshot([
        { id: 0, unit: 0, order: Order.Wait },
        { id: 1, unit: 1, order: Order.Wait },
        { id: 2, unit: 2, order: Order.Raze },
      ]),
    );
    expect(aboutWaiting([0, 1, 2], roster)).toBe("2 of them wait for the others");
    expect(aboutWaiting([0, 2], roster)).toBe("1 of them waits for the others");
    expect(aboutWaiting([0, 1], roster)).toBe("Waiting for the others");
    expect(aboutWaiting([2], roster)).toBe("");
    expect(aboutWaiting([], roster)).toBe("");
  });

  test("engineers have nothing to do once they have had no order and no enemy for a while", () => {
    const at = (tick: number, how: Partial<Member>) =>
      snapshot([{ id: 0, unit: 0, kind: 1, ...how }], tick);
    const roster = seen(at(1, {}));
    const idle = () => roster.idle(0);
    // From the start, and not only after a while.
    expect(idle()).toEqual([0]);
    roster.update(at(10, { order: Order.Dig }), KINDS, 500);
    expect(idle()).toEqual([]);
    roster.update(at(20, {}), KINDS, 1000);
    expect(idle()).toEqual([]);
    roster.update(at(60, {}), KINDS, 3000);
    expect(idle()).toEqual([0]);
    roster.update(at(61, { flags: FLAG.inside }), KINDS, 3050);
    expect(idle()).toEqual([]);
    expect(roster.idle(1), "of another player").toEqual([]);
  });

  test("only those who dig or build are counted as idle", () => {
    const roster = seen(
      snapshot([
        { id: 0, unit: 0 },
        { id: 1, unit: 1, kind: 1 },
      ]),
    );
    expect(roster.idle(0)).toEqual([1]);
  });
});

test("the idle ones come one after the other", () => {
  expect(nextIdle([2, 5, 9], undefined)).toBe(2);
  expect(nextIdle([2, 5, 9], 2)).toBe(5);
  expect(nextIdle([2, 5, 9], 6)).toBe(9);
  expect(nextIdle([2, 5, 9], 9)).toBe(2);
  expect(nextIdle([], 9)).toBeUndefined();
});

describe("what a unit is said to do", () => {
  const unit = (how: Partial<Member>) => {
    const found = seen(snapshot([{ id: 0, unit: 0, kind: 1, ...how }])).units.get(0);
    if (!found) throw new Error("it is gone");
    return found;
  };
  test.each([
    [{}, "Waiting for orders", "idle"],
    [{ flags: FLAG.target }, "Firing", undefined],
    [{ order: Order.Move }, "Moving", undefined],
    [{ order: Order.Attack }, "Attacking", undefined],
    [{ order: Order.Attack, flags: FLAG.target }, "Firing", undefined],
    [{ order: Order.Attack, role: Role.Beside }, "Clearing a bunker", undefined],
    [
      { order: Order.Attack, role: Role.Inside, flags: FLAG.inside | FLAG.target },
      "Clearing a bunker",
      undefined,
    ],
    [{ order: Order.Enter }, "Going into a bunker", undefined],
    [{ order: Order.Raze }, "Tearing down a building", undefined],
    [{ order: Order.Pass }, "Going into a tunnel", undefined],
    [{ order: Order.Pass, flags: FLAG.inside }, "In a tunnel", undefined],
    [{ order: Order.Raze, flags: FLAG.target }, "Firing", undefined],
    [{ order: Order.Wait }, "Waiting for the others", undefined],
    [{ order: Order.Wait, fear: 4 }, "Under fire", "fire"],
    [{ order: Order.Patrol }, "Patrolling", undefined],
    [{ order: Order.Smoke }, "Laying smoke", undefined],
    [{ order: Order.Grenade }, "Throwing a grenade", undefined],
    [{ flags: FLAG.inside }, "In a bunker", undefined],
    [{ order: Order.Dig, flags: FLAG.working }, "Digging a trench", "dig"],
    [{ order: Order.LayWall, flags: FLAG.working }, "Laying sandbags", "dig"],
    [{ order: Order.LayWire, flags: FLAG.working }, "Laying wire", "dig"],
    [{ order: Order.LayMines, flags: FLAG.working }, "Laying mines", "dig"],
    [{ order: Order.Build, flags: FLAG.working }, "Building", "build"],
    [{ order: Order.Mend, flags: FLAG.working }, "Repairing a vehicle", "build"],
    [{ fear: 4, order: Order.Dig }, "Under fire", "fire"],
    [{ fear: 90, flags: FLAG.pinned }, "Pinned down", "pinned"],
    [{ gun: Gun.settingUp }, "Setting up the gun", "idle"],
    [{ gun: Gun.settingUp, flags: FLAG.target }, "Setting up the gun", undefined],
    [{ gun: Gun.ready }, "Gun ready", "idle"],
    [{ gun: Gun.ready, resting: true }, "Gun ready on an edge", "idle"],
    [{ gun: Gun.ready, flags: FLAG.target }, "Firing", undefined],
    [{ gun: Gun.ready, flags: FLAG.inside }, "In a bunker", undefined],
    [{ gun: Gun.packingUp, order: Order.Move }, "Packing up the gun", undefined],
    [{ gun: Gun.packingUp, order: Order.Move, fear: 4 }, "Under fire", "fire"],
    [{ fear: 90, flags: FLAG.pinned | FLAG.inside }, "Pinned down in a bunker", "pinned"],
    [{ order: Order.FireAt, gun: Gun.settingUp }, "Setting up the gun", undefined],
    [{ order: Order.FireAt, gun: Gun.ready }, "Firing at a place", undefined],
    [{ order: Order.FireAt, flags: FLAG.target }, "Firing at a place", undefined],
    [{ order: Order.Hold, gun: Gun.ready }, "Holding fire", "held"],
    // The player has to see it, whatever else happens to them.
    [{ order: Order.Hold, gun: Gun.settingUp, fear: 4 }, "Holding fire", "held"],
    [{ order: Order.Hold, fear: 90, flags: FLAG.pinned }, "Pinned down", "pinned"],
    // They are always under fire then.
    [{ order: Order.Charge, fear: 40, flags: FLAG.target }, "Charging a trench", "charge"],
    [{ order: Order.FallBack }, "Falling back", "back"],
    [{ order: Order.FallBack, fear: 90, flags: FLAG.target }, "Falling back", "back"],
    [{ order: Order.FallBack, flags: FLAG.inside }, "Falling back", "back"],
  ] as const)("%o", (how, words, plight) => {
    expect(doing(unit(how))).toBe(words);
    expect(plightOf(unit(how), true)).toBe(plight);
  });

  const waits: Tended = {
    ...{ unit: 0, kept: Kept.not, has: 2, full: 4, companion: false },
    ...{ percent: 50, seconds: 5, health: 100 },
  };
  test.each([
    [{}, "Next soldier in 5 s", "joins"],
    [{ companion: true }, "New drone in 5 s", "joins"],
    // Of those who are treated while others come, the others are said.
    [{ health: 60 }, "Next soldier in 5 s", "joins"],
    [{ has: 4, health: 60 }, "Getting patched up, 60%", "joins"],
    [{ kept: Kept.nobodyLeft, health: 60 }, "Getting patched up, 60%", "joins"],
    [{ kept: Kept.nobodyLeft }, "Nobody left to come", undefined],
    [{ kept: Kept.mapFull }, "Nobody comes: the map is full", undefined],
    [{ kept: Kept.enemyNear }, "Nobody comes: enemy too close", undefined],
    [{ kept: Kept.underFire }, "Nobody comes while they are shot at", undefined],
    [{ kept: Kept.enemyNear, has: 4, health: 60 }, "Not patched up: enemy too close", undefined],
    [
      { kept: Kept.underFire, has: 4, health: 60 },
      "Not patched up while they are shot at",
      undefined,
    ],
  ] as const)("at its edge of the map: %o", (how, words, plight) => {
    const roster = new Roster();
    roster.update(snapshot([{ id: 0, unit: 0 }]), KINDS, 0);
    roster.tend([{ ...waits, ...how }], 20);
    const state = roster.units.get(0) as UnitState;
    expect(doing(state)).toBe(words);
    expect(plightOf(state, false)).toBe(plight);
    // Whatever else happens comes first.
    state.struck = true;
    expect(doing(state)).toBe("Under fire");
    expect(plightOf(state, false)).toBe("fire");
  });

  test("whoever turns into a building does not work on it", () => {
    const goes = unit({ order: Order.Build });
    const nest = { builds: "nest", percent: 0, grows: true };
    expect(doing(goes, nest)).toBe("Going to grow a nest");
    expect(doing(goes, { ...nest, waits: "A wreck is in the way" })).toBe("A wreck is in the way");
    expect(plightOf(goes, true)).toBe("build");
    expect(plightOf(goes, true, true)).toBe("grow");
    expect(plightOf(unit({}), true, true)).toBe("idle");
  });

  test("why it does not fire at a place is said as soon as it is known", () => {
    const held = unit({ order: Order.Hold });
    expect(doing(held, { waits: "Rifle squad in danger" })).toBe(
      "Holding fire: rifle squad in danger",
    );
    expect(doing(unit({ order: Order.FireAt }), { waits: "Too far" })).toBe("Firing at a place");
  });

  test("whom it guards is said as soon as it is known", () => {
    const guards = unit({ order: Order.Guard });
    expect(doing(guards)).toBe("Guarding");
    expect(doing(guards, { guards: "a tank" })).toBe("Guarding a tank");
    const struck = unit({ order: Order.Guard, fear: 90, flags: FLAG.pinned });
    expect(doing(struck, { guards: "a tank" })).toBe("Pinned down");
    expect(guards.owner).toBe(0);
  });

  test("whoever carries the gun speaks for the whole team", () => {
    const team = [
      { id: 0, unit: 0 },
      { id: 1, unit: 0, gun: Gun.settingUp },
      { id: 2, unit: 0 },
    ];
    const roster = seen(snapshot(team));
    const state = () => roster.units.get(0);
    expect(state() && doing(state() as UnitState)).toBe("Setting up the gun");
    roster.update(snapshot([{ id: 0, unit: 0 }]), KINDS, 100);
    expect(state() && doing(state() as UnitState)).toBe("Waiting for orders");
  });

  test("work has a percentage, and mending has a word of its own", () => {
    const digging = unit({ order: Order.Dig, flags: FLAG.working });
    const building = unit({ order: Order.Build, flags: FLAG.working });
    expect(doing(digging, { percent: 43, mending: false, another: false })).toBe(
      "Digging a trench, 43%",
    );
    const bunker = { builds: "bunker", another: false };
    expect(doing(building, { ...bunker, percent: 64, mending: true })).toBe(
      "Mending a bunker, 64%",
    );
    const armoury = { builds: "armoury", another: false };
    expect(doing(building, { ...armoury, percent: 5, mending: false })).toBe(
      "Building an armoury, 5%",
    );
    const tank = { builds: "heavy_vehicle", another: false, mending: true };
    expect(doing(unit({ order: Order.Mend }), { ...tank, percent: 43 })).toBe(
      "Repairing a tank, 43%",
    );
    expect(doing(digging, { percent: 97, mending: true, another: false })).toBe(
      "Mending a trench, 97%",
    );
    const laying = unit({ order: Order.LayWall, flags: FLAG.working });
    expect(doing(laying, { percent: 20, mending: false, another: false })).toBe(
      "Laying sandbags, 20%",
    );
    expect(doing(laying, { percent: 80, mending: true, another: false })).toBe(
      "Mending a low wall, 80%",
    );
    const wiring = unit({ order: Order.LayWire, flags: FLAG.working });
    expect(doing(wiring, { percent: 20, mending: false, another: false })).toBe("Laying wire, 20%");
    expect(doing(wiring, { percent: 80, mending: true, another: false })).toBe("Mending wire, 80%");
    const mining = unit({ order: Order.LayMines, flags: FLAG.working });
    expect(doing(mining, { percent: 20, mending: false, another: false })).toBe(
      "Laying mines, 20%",
    );
  });

  test("work that nobody sent them to is called another one", () => {
    const digging = unit({ order: Order.Dig, flags: FLAG.working });
    const building = unit({ order: Order.Build, flags: FLAG.working });
    const found = { percent: 5, another: true };
    expect(doing(digging, { ...found, mending: false })).toBe("Digging another trench, 5%");
    const bunker = { ...found, builds: "bunker" };
    expect(doing(building, { ...bunker, mending: false })).toBe("Building another bunker, 5%");
    expect(doing(building, { ...bunker, mending: true })).toBe("Mending another bunker, 5%");
    const traps = { ...found, builds: "tank_traps" };
    expect(doing(building, { ...traps, mending: false })).toBe("Building more tank traps, 5%");
    const laying = unit({ order: Order.LayWall, flags: FLAG.working });
    expect(doing(laying, { ...found, mending: false })).toBe("Laying more sandbags, 5%");
    expect(doing(laying, { ...found, mending: true })).toBe("Mending another low wall, 5%");
    const wiring = unit({ order: Order.LayWire, flags: FLAG.working });
    expect(doing(wiring, { ...found, mending: false })).toBe("Laying more wire, 5%");
    expect(doing(wiring, { ...found, mending: true })).toBe("Mending other wire, 5%");
    const mining = unit({ order: Order.LayMines, flags: FLAG.working });
    expect(doing(mining, { ...found, mending: false })).toBe("Laying more mines, 5%");
  });

  test("those who wait say what for, unless they have worse to report", () => {
    const waits = "An enemy tank is in the way";
    const progress = { percent: 0, mending: false, another: false, waits };
    expect(doing(unit({ order: Order.Build }), progress)).toBe(waits);
    expect(doing(unit({ order: Order.Dig }), progress)).toBe(waits);
    expect(doing(unit({ order: Order.LayWall }), progress)).toBe(waits);
    expect(doing(unit({ order: Order.LayWire }), progress)).toBe(waits);
    expect(doing(unit({ order: Order.LayMines }), progress)).toBe(waits);
    expect(doing(unit({ order: Order.Dig, fear: 90, flags: FLAG.pinned }), progress)).toBe(
      "Pinned down",
    );
  });

  test("riflemen without orders are not idle, they hold their ground", () => {
    expect(plightOf(unit({}), false)).toBeUndefined();
  });
});

describe("the row of selected units", () => {
  const roster = seen(
    snapshot([
      { id: 0, unit: 0, kind: 1 },
      { id: 1, unit: 1 },
      { id: 2, unit: 2 },
      { id: 3, unit: 3 },
      { id: 4, unit: 4, kind: 2 },
    ]),
  );
  test("has a place for each, in the order of their kinds", () => {
    expect(arrange([0, 1, 2, 3, 4], roster, 5)).toEqual([[1], [2], [3], [0], [4]]);
  });
  test("puts them together by kind when there are too many", () => {
    expect(arrange([0, 1, 2, 3, 4], roster, 4)).toEqual([[1, 2, 3], [0], [4]]);
  });
  test("leaves out whoever is gone", () => {
    expect(arrange([1, 77], roster, 4)).toEqual([[1]]);
  });
});

test("a group is known by its commonest kind and by what is left of it", () => {
  const roster = seen(
    snapshot([
      { id: 0, unit: 0, health: 50 },
      { id: 1, unit: 0, health: 50 },
      { id: 2, unit: 1 },
      { id: 3, unit: 1 },
      { id: 4, unit: 1 },
      { id: 5, unit: 1 },
      { id: 6, unit: 2, kind: 2, health: 85, fear: 1 },
    ]),
  );
  // A quarter, all and 85 percent.
  expect(summarise([0, 1, 2], roster, KINDS)).toEqual({
    kind: 0,
    size: 3,
    strength: 70,
    struck: true,
    pinned: 0,
    weak: 0,
    best: undefined,
  });
  expect(summarise([1], roster, KINDS)).toMatchObject({ size: 1, strength: 100, struck: false });
  expect(summarise([99], roster, KINDS)).toBeUndefined();
});

describe("those that should go back", () => {
  const weak = (members: Member[], left: number | undefined = 20, tended: Tended[] = []) => {
    const roster = new Roster();
    roster.tend(tended, left);
    roster.update(snapshot(members), KINDS, 0);
    return summarise([0, 1], roster, KINDS)?.weak;
  };
  const some = (count: number, how: Partial<Member> = {}) =>
    [...Array(count).keys()].map((id) => ({ id, unit: 0, ...how }));

  test("have lost half of their people", () => {
    expect(weak(some(3))).toBe(0);
    expect(weak(some(2))).toBe(1);
    expect(weak([...some(2), { id: 9, unit: 1 }])).toBe(2);
    // Wounds alone do not count, as nobody new would come.
    expect(weak(some(4, { health: 30 }))).toBe(0);
  });

  test("or are vehicles with half of their health", () => {
    expect(weak(some(1, { kind: 2, health: 51 }))).toBe(0);
    expect(weak(some(1, { kind: 2, health: 50 }))).toBe(1);
  });

  test("are only those who ever fall back", () => {
    const roster = new Roster();
    roster.tend([], 20);
    const kinds = KINDS.map((kind) => ({ ...kind, falls_back: false }));
    roster.update(snapshot(some(1)), kinds, 0);
    expect(summarise([0], roster, kinds)?.weak).toBe(0);
  });

  test("are not counted once they do, or while it would not help", () => {
    expect(weak(some(2, { order: Order.FallBack }))).toBe(0);
    const tended = [
      {
        ...{ unit: 0, kept: Kept.not, has: 2, full: 4, companion: false },
        ...{ percent: 50, seconds: 5, health: 100 },
      },
    ];
    expect(weak(some(2), 20, tended)).toBe(0);
    expect(weak(some(2), 0)).toBe(0);
    expect(weak(some(1, { kind: 2, health: 50 }), 0)).toBe(1);
  });

  test("are not known in a battle without a place to go to", () => {
    const roster = seen(snapshot([...some(2), { id: 9, unit: 1, kind: 2, health: 50 }]));
    expect(summarise([0, 1], roster, KINDS)?.weak).toBe(0);
  });
});

test("of several units, those that have learned the most are counted", () => {
  const members = [0, 1, 2, 3].map((unit) => ({ id: unit, unit }));
  const learned = new Map([1, 2, 1].map((level, unit) => [unit, { level, percent: 0 }]));
  const roster = seen(snapshot(members, 1, learned));
  const best = (...units: number[]) =>
    bestOf(units.flatMap((unit) => roster.units.get(unit) ?? []));
  expect(best(0, 1, 2, 3)).toEqual({ level: 2, count: 1 });
  expect(best(0, 2, 3)).toEqual({ level: 1, count: 2 });
  expect(best(3)).toBeUndefined();
  expect(summarise([0, 1], roster, KINDS)?.best).toEqual({ level: 2, count: 1 });
});

describe("the whole army", () => {
  test("is everybody who fights and would not have to leave a bunker", () => {
    const roster = seen(
      snapshot([
        { id: 0, unit: 9 },
        { id: 1, unit: 3, kind: 2 },
        { id: 2, unit: 4, kind: 1 },
        { id: 3, unit: 5, flags: FLAG.inside },
      ]),
    );
    expect(roster.army(0)).toEqual([3, 9]);
    expect(roster.army(1)).toEqual([]);
  });

  test("is selected as a whole first, and then without those who hold a trench", () => {
    const [army, holding] = [[1, 2, 3, 4], new Set([2, 3])];
    expect(nextArmy([], army, holding)).toEqual(army);
    expect(nextArmy([1, 4, 7], army, holding)).toEqual(army);
    expect(nextArmy(army, army, holding)).toEqual([1, 4]);
    expect(nextArmy([1, 4], army, holding)).toEqual(army);
  });

  test("stays selected if everybody holds a trench, or nobody does", () => {
    expect(nextArmy([1, 2], [1, 2], new Set())).toEqual([1, 2]);
    expect(nextArmy([1, 2], [1, 2], new Set([1, 2]))).toEqual([1, 2]);
  });
});

describe("going from one kind to the next", () => {
  test("begins at either end and goes round", () => {
    expect(nextKind([0, 2, 5], undefined, 1)).toBe(0);
    expect(nextKind([0, 2, 5], undefined, -1)).toBe(5);
    expect(nextKind([0, 2, 5], 2, 1)).toBe(5);
    expect(nextKind([0, 2, 5], 5, 1)).toBe(0);
    expect(nextKind([0, 2, 5], 0, -1)).toBe(5);
  });

  test("picks nobody out of only one kind", () => {
    expect(nextKind([2], undefined, 1)).toBeUndefined();
    expect(nextKind([], undefined, 1)).toBeUndefined();
  });

  test("goes on from a kind that is gone", () => {
    expect(nextKind([0, 5], 2, 1)).toBe(5);
    expect(nextKind([0, 5], 2, -1)).toBe(0);
  });
});
