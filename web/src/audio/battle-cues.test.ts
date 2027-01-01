import { describe, expect, test } from "vitest";
import { IMPACT_SECONDS } from "../render/breaker/blow.ts";
import { ROUND_SECONDS } from "../render/delver/dig.ts";
import { RELEASE_SECONDS as WHIP_SECONDS } from "../render/slinger/throw.ts";
import { RELEASE_SECONDS, UNDER_RELEASE_SECONDS } from "../render/soldier/throw-moves.ts";
import type { Frame } from "../sim/interpolator.ts";
import { type BattleEvent, Order, Role, Thrown } from "../sim/snapshot.ts";
import { Surface } from "../terrain/surface.ts";
import { BattleCues } from "./battle-cues.ts";
import { SOUNDS } from "./catalogue.ts";
import { Mixer } from "./mixer.ts";

const KINDS = [
  { name: "rifle_squad", steers: false, movement: "foot" },
  { name: "carver_pack", steers: false, movement: "scuttle" },
  { name: "light_vehicle", steers: true, movement: "wheels" },
  { name: "heavy_vehicle", steers: true, movement: "tracks" },
  { name: "driller_team", steers: false, movement: "foot" },
  { name: "delver", steers: false, movement: "scuttle", digs_tunnels: true },
];
const WEAPONS = [
  { name: "rifle", blast_cm: 0, melee: false, spends_itself: false },
  { name: "machine_gun", blast_cm: 0, melee: false, spends_itself: false },
  { name: "tank_gun", blast_cm: 320, melee: false, spends_itself: false },
  { name: "mortar", blast_cm: 420, melee: false, spends_itself: false },
  { name: "blades", blast_cm: 0, melee: true, spends_itself: false },
  { name: "launcher", blast_cm: 150, melee: false, spends_itself: false },
  { name: "mine", blast_cm: 300, melee: false, spends_itself: false },
  { name: "hammers", blast_cm: 0, melee: true, spends_itself: false },
  { name: "drill", blast_cm: 0, melee: true, spends_itself: false },
  { name: "bone_lance", blast_cm: 0, melee: false, spends_itself: false },
  { name: "pile_driver", blast_cm: 300, melee: true, spends_itself: false },
  { name: "bile_sac", blast_cm: 520, melee: true, spends_itself: true },
];
const COMMON = { tick: 1, entity: 3, x: 10, z: 20 };
const WORKING = 1 << 24;
const BELOW = 16 << 24;
/** Working on that order, as `orderIn` reads it. */
const at = (order: Order) =>
  WORKING | ((order & 7) << 29) | ((order & 8) << 20) | ((order & 16) << 16);

interface Said {
  sound: string;
  x: number;
  z: number;
  delay: number;
  level: number;
}

function listener(ground: (x: number, z: number) => number = () => Surface.Soil) {
  const said: Said[] = [];
  const moved: { loop: string; x: number; z: number; speed: number }[] = [];
  const cues = new BattleCues(
    (sound, x, z, delay, level) => said.push({ sound, x, z, delay, level }),
    (loop, x, z, speed) => moved.push({ loop, x, z, speed }),
    ground,
  );
  cues.info = { unit_kinds: KINDS, weapons: WEAPONS };
  return { cues, said, moved, sounds: () => said.map(({ sound }) => sound) };
}

/** A frame with some members, each of a kind at a place. */
function frame(members: { id: number; kind: number; x: number; z?: number; bits?: number }[]) {
  const column = (of: (m: (typeof members)[number]) => number) => Int32Array.from(members, of);
  const metres = (of: (m: (typeof members)[number]) => number) => Float32Array.from(members, of);
  return {
    count: members.length,
    ids: column(({ id }) => id),
    unitIds: column(({ id }) => id),
    packed: column(({ kind, bits = 0 }) => kind | bits),
    state: column(() => 0),
    x: metres(({ x }) => x),
    z: metres(({ z = 0 }) => z),
    heading: metres(() => 0),
    aim: metres(() => 0),
    learned: new Map(),
  } satisfies Frame;
}
const NOBODY = frame([]);

/** Lets time go by in frames of a 60th of a second. */
function pass(cues: BattleCues, seconds: number, now = NOBODY, sites: Site[] = []): void {
  for (let i = 0; i < Math.round(seconds * 60); i++) cues.frame(now, 1 / 60, sites);
}
type Site = Parameters<BattleCues["frame"]>[2][number];

const shot = (weapon: number, hit: boolean, high = false): BattleEvent => ({
  ...COMMON,
  type: "shot",
  weapon,
  hit,
  high,
  toX: 62,
  toZ: 20,
});

describe("BattleCues", () => {
  test("each weapon has its own sound, at its muzzle", () => {
    const { cues, said, sounds } = listener();
    cues.take([shot(0, true), shot(1, true), shot(2, true), shot(5, true)]);
    expect(sounds()).toEqual(["rifle", "machine-gun", "tank-gun", "launcher"]);
    expect(said[0]).toMatchObject({ x: 10, z: 20 });
  });

  test("a gun keeps its rhythm: all its shots are late by the same", () => {
    const { cues, said } = listener();
    for (let i = 0; i < 5; i++) cues.take([shot(1, true)]);
    expect(new Set(said.map(({ delay }) => delay)).size).toBe(1);
    // But not everyone's, or a volley would be one bang.
    cues.take([{ ...shot(1, true), entity: 4 }]);
    expect(new Set(said.map(({ delay }) => delay)).size).toBe(2);
    for (const { delay } of said) expect(delay).toBeLessThan(0.05);
  });

  test("a miss is heard where it strikes the earth, when it gets there", () => {
    const { cues, said, sounds } = listener();
    cues.take([shot(0, false)]);
    expect(sounds()).toEqual(["rifle"]);
    pass(cues, 0.1);
    expect(sounds()).toEqual(["rifle"]);
    pass(cues, 0.3);
    expect(sounds()).toEqual(["rifle", "impact"]);
    expect(said[1]).toMatchObject({ x: 62, z: 20 });
  });

  test("a miss at an aircraft strikes nothing", () => {
    const { cues, sounds } = listener();
    cues.take([shot(0, false, true)]);
    pass(cues, 1);
    expect(sounds()).toEqual(["rifle"]);
  });

  test("blades cut and creatures shriek", () => {
    const { cues, sounds } = listener();
    cues.take([shot(4, true)]);
    expect(sounds()).toContain("slash");
    expect(sounds()).toContain("shriek");
    expect(sounds()).not.toContain("rifle");
  });

  test("a hammer thuds and does not cut", () => {
    const { cues, sounds } = listener();
    cues.take([shot(7, true)]);
    expect(sounds()).toEqual(["shriek"]);
    pass(cues, IMPACT_SECONDS - 0.02);
    expect(sounds()).toEqual(["shriek"]);
    pass(cues, 0.05);
    expect(sounds()).toEqual(["shriek", "bunker-blast"]);
  });

  test("the hammer of a machine is heard once, where it lands, and nobody screams", () => {
    const { cues, said, sounds } = listener();
    const blow = { ...shot(10, true), toX: 13, toZ: 20 } as BattleEvent;
    cues.take([blow, { ...COMMON, type: "blast", weapon: 10 }]);
    expect(sounds()).toEqual([]);
    pass(cues, IMPACT_SECONDS + 0.05);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ sound: "bunker-blast", x: 13, z: 20 });
  });

  test("a lance is heard as it leaves, and again where it comes down", () => {
    for (const hit of [true, false]) {
      const { cues, said, sounds } = listener();
      const thrown = { ...shot(9, hit), toX: 10, toZ: 70 } as BattleEvent;
      cues.take([thrown]);
      expect(sounds()).toEqual(["shriek"]);
      pass(cues, WHIP_SECONDS + 0.03);
      expect(sounds()).toEqual(["shriek", "throw"]);
      pass(cues, 0.4);
      expect(sounds()).toEqual(["shriek", "throw"]);
      pass(cues, 0.3);
      expect(said.at(-1)).toMatchObject({ sound: "stake", x: 10, z: 70 });
      expect(said.length).toBe(3);
    }
  });

  test("a mortar is heard, then its shell coming down, then the explosion", () => {
    const { cues, said, sounds } = listener();
    const launch: BattleEvent = {
      ...COMMON,
      type: "launch",
      weapon: 3,
      toX: 80,
      toZ: 30,
      seconds: 3,
    };
    cues.take([launch]);
    expect(sounds()).toEqual(["mortar"]);
    pass(cues, 1.5);
    expect(sounds()).toEqual(["mortar"]);
    pass(cues, 1);
    expect(sounds()).toEqual(["mortar", "incoming"]);
    expect(said[1]).toMatchObject({ x: 80, z: 30 });
    cues.take([{ ...COMMON, type: "blast", weapon: 3 }]);
    expect(sounds().at(-1)).toBe("explosion");
  });

  test("nothing comes down while the battle is paused, or after a new one has begun", () => {
    const { cues, sounds } = listener();
    cues.take([shot(0, false)]);
    for (let i = 0; i < 100; i++) cues.frame(NOBODY, 0, []);
    expect(sounds()).toEqual(["rifle"]);
    cues.clear();
    pass(cues, 1);
    expect(sounds()).toEqual(["rifle"]);
  });

  test("a small charge is quieter than a large shell", () => {
    const { cues, said } = listener();
    const blast = { ...COMMON, type: "blast" } as const;
    cues.take([
      { ...blast, weapon: 5 },
      { ...blast, weapon: 2 },
      { ...blast, weapon: 255 },
    ]);
    const [charge = 0, shell = 0, bomb = 0] = said.map(({ level }) => level);
    expect(charge).toBeLessThan(shell);
    expect(shell).toBeLessThan(bomb);
  });

  test("whoever blows up calls once more, and is heard", () => {
    const { cues, sounds } = listener();
    cues.take([{ ...COMMON, type: "blast", weapon: 11 }]);
    expect(sounds()).toEqual(["shriek", "explosion"]);
  });

  test("a mine sounds different from a shell", () => {
    const { cues, sounds } = listener();
    cues.take([{ ...COMMON, type: "blast", weapon: 6 }]);
    expect(sounds()).toEqual(["mine-blast"]);
  });

  test("everyone dies in their own way, and bunkers fall down", () => {
    const { cues, sounds } = listener();
    const death = { ...COMMON, type: "death", weapon: 0, owner: 0, heading: 0 } as const;
    cues.take([0, 1, 2, 3].map((kind) => ({ ...death, kind })));
    cues.take([{ ...COMMON, type: "collapse", weapon: 255, kind: 0, heading: 0 }]);
    expect(sounds()).toEqual(["fall", "creature-death", "wreck", "wreck", "collapse"]);
  });

  test("a grenade leaves the hand, lands on the floor of a structure, and is a dull bang there", () => {
    const { cues, said, sounds } = listener();
    const into = { what: Thrown.Inside, toX: 12, toZ: 20, seconds: 0.9, bursts: 2.2 };
    cues.take([{ ...COMMON, type: "throw", weapon: 255, ...into }]);
    pass(cues, UNDER_RELEASE_SECONDS - 0.1);
    expect(sounds()).toEqual([]);
    pass(cues, 0.2);
    expect(said).toMatchObject([{ sound: "throw", x: COMMON.x, z: COMMON.z }]);
    pass(cues, 0.5);
    expect(said[1]).toMatchObject({ sound: "grenade-roll", x: 12, z: 20 });
    cues.take([{ ...COMMON, type: "burst", weapon: 255, structure: 0 }]);
    expect(sounds()).toEqual(["throw", "grenade-roll", "bunker-blast"]);
  });

  test("one in the open is heard where it leaves the hand and where it comes down", () => {
    const thrown = { type: "throw", toX: 30, toZ: 20, seconds: 1.8 } as const;
    const { cues, said, sounds } = listener();
    cues.take([{ ...COMMON, ...thrown, weapon: 5, what: Thrown.Grenade, bursts: 3.3 }]);
    pass(cues, RELEASE_SECONDS + 0.1);
    expect(sounds()).toEqual(["throw"]);
    pass(cues, 1.2);
    expect(said[1]).toMatchObject({ sound: "grenade-roll", x: 30, z: 20 });
    // Nobody has seen who threw this one.
    const other = listener();
    other.cues.take([
      { ...COMMON, ...thrown, entity: -1, weapon: 5, what: Thrown.Grenade, bursts: 3.3 },
    ]);
    pass(other.cues, 2);
    expect(other.sounds()).toEqual(["grenade-roll"]);
  });

  test("smoke is heard as it is thrown or fired, and as it comes down", () => {
    const smoke = { what: Thrown.Smoke, toX: 30, toZ: 20, seconds: 1.8, bursts: 1.8 };
    for (const [weapon, first] of [
      [255, ["throw"]],
      [2, ["mortar", "incoming"]],
    ] as const) {
      const { cues, sounds } = listener();
      cues.take([{ ...COMMON, type: "throw", weapon, ...smoke }]);
      pass(cues, 1.7);
      expect(sounds()).toEqual(first);
      pass(cues, 0.2);
      expect(sounds()).toEqual([...first, "impact"]);
    }
  });

  test("a drill is heard, and nobody who has one shrieks", () => {
    const { cues, moved, sounds } = listener();
    cues.take([{ ...COMMON, type: "shot", weapon: 8, toX: 11, toZ: 20, hit: true }]);
    expect(sounds()).toEqual(["saw"]);
    for (let i = 0; i < 600; i++) cues.frame(frame([{ id: 1, kind: 4, x: i * 0.06 }]), 1 / 60, []);
    expect(sounds()).toEqual(["saw"]);
    expect(moved).toEqual([]);
  });

  test("whoever storms a structure is heard on its planks while they run", () => {
    const { cues, sounds } = listener();
    const [inside, beside] = [Role.Inside << 21, Role.Beside << 21];
    const at = (x: number, bits: number) => frame([{ id: 1, kind: 0, x, bits }]);
    for (let i = 0; i < 30; i++) cues.frame(at(i * 0.06, beside), 1 / 60, []);
    expect(sounds()).toEqual([]);
    for (let i = 30; i < 60; i++) cues.frame(at(i * 0.06, inside), 1 / 60, []);
    expect(new Set(sounds())).toEqual(new Set(["boots-planks"]));
    const heard = sounds().length;
    pass(cues, 1, at(60 * 0.06, inside));
    expect(sounds().length).toBeLessThanOrEqual(heard + 1);
  });

  test("diggers are heard stroke by stroke, and nobody else", () => {
    const { cues, said, sounds } = listener();
    const now = frame([
      { id: 1, kind: 0, x: 5, bits: WORKING },
      { id: 2, kind: 0, x: 9 },
    ]);
    pass(cues, 17, now);
    expect(new Set(sounds())).toEqual(new Set(["dig"]));
    expect(sounds().length).toBe(10);
    expect(said.every(({ x }) => x === 5)).toBe(true);
  });

  test("work beside an unfinished bunker is hammering, not digging", () => {
    const { cues, sounds } = listener();
    const now = frame([{ id: 1, kind: 0, x: 5, bits: WORKING }]);
    pass(cues, 20, now, [{ x: 8, z: 0, finished: false, health: 40 }]);
    expect(new Set(sounds())).toEqual(new Set(["hammer", "timber", "saw"]));
    // Mending is, too. Beside one that is whole they must be digging.
    const other = listener();
    pass(other.cues, 20, now, [{ x: 8, z: 0, finished: true, health: 100 }]);
    expect(new Set(other.sounds())).toEqual(new Set(["dig"]));
  });

  test("a saw is heard now and then between the hammers, and never two of them in step", () => {
    for (const first of [1, 6, 11, 40]) {
      const { cues, said } = listener();
      // Two squads.
      const all = Array.from({ length: 8 }, (_, k) => k);
      const people = all.map((k) => ({ id: first + k, kind: 0, x: k / 2, bits: WORKING }));
      const saws: { at: number; who: number }[] = [];
      for (let i = 0; i < 60 * 60; i++) {
        const before = said.length;
        cues.frame(frame(people), 1 / 60, [{ x: 2, z: 3, finished: false, health: 40 }]);
        const now = said.slice(before).filter(({ sound }) => sound === "saw");
        saws.push(...now.map(({ x }) => ({ at: i / 60, who: x })));
      }
      expect(new Set(saws.map(({ who }) => who)).size, "each of them has a turn").toBe(8);
      const gaps = saws.slice(1).map(({ at }, i) => at - (saws[i]?.at ?? 0));
      expect(Math.min(...gaps), "they saw in step").toBeGreaterThan(SOUNDS.saw.gap);
      const share = saws.length / said.length;
      expect(share).toBeGreaterThan(0.08);
      expect(share).toBeLessThan(0.17);
    }
  });

  test("sandbags thud, stakes are driven in, and wire is unrolled between them", () => {
    const heard = (order: Order) => {
      const { cues, sounds } = listener();
      pass(cues, 17, frame([{ id: 1, kind: 0, x: 5, bits: at(order) }]));
      return sounds();
    };
    expect(new Set(heard(Order.LayWall))).toEqual(new Set(["sandbag"]));
    const wire = heard(Order.LayWire);
    expect(new Set(wire)).toEqual(new Set(["stake", "wire-unroll"]));
    expect(wire.length).toBe(10);
    expect(wire.filter((sound) => sound === "stake").length).toBeGreaterThan(5);
    expect(new Set(heard(Order.LayMines))).toEqual(new Set(["dig", "mine-arm"]));
    expect(new Set(heard(Order.Mend))).toEqual(new Set(["hammer"]));
  });

  /** Wire from 10 to 12 m, and bags that something drove over from 20 to 22 m. */
  const laid = (kind: number) => (x: number) =>
    x >= 10 && x < 12 ? kind : x >= 20 && x < 22 ? Surface.BrokenWall0 : Surface.Soil;

  /** Some of a kind go past all that side by side, as fast as they do. */
  function cross(kind: number, count: number, wire: number, metresPerSecond: number) {
    const { cues, said } = listener(laid(wire));
    const heard: { sound: string; at: number }[] = [];
    let now = 0;
    for (let x = 5; x < 25; x += metresPerSecond / 60) {
      now += 1 / 60;
      const row = Array.from({ length: count }, (_, id) => ({ id, kind, x: x - id * 0.02, z: id }));
      cues.frame(frame(row), 1 / 60, []);
      for (const { sound } of said.splice(0)) heard.push({ sound, at: now });
    }
    return heard;
  }

  test("whoever is caught in wire rattles it, and flat wire does not rattle", () => {
    const of = (heard: { sound: string }[]) => heard.map(({ sound }) => sound);
    const rattles = of(cross(0, 1, Surface.Wire2, 1));
    expect(new Set(rattles)).toEqual(new Set(["wire-rattle"]));
    expect(rattles.length).toBeGreaterThan(1);
    expect(rattles.length).toBeLessThan(5);
    expect(cross(0, 1, Surface.FlatWire, 1)).toEqual([]);
    expect(cross(0, 1, Surface.Wire1, 1)).toEqual([]);
  });

  test("whoever stands in wire is quiet", () => {
    const { cues, said } = listener(() => Surface.Wire2);
    pass(cues, 10, frame([{ id: 1, kind: 0, x: 5 }]));
    expect(said).toEqual([]);
  });

  test("a tank crushes wire and sandbags once each", () => {
    const heard = cross(3, 1, Surface.FlatWire, 5);
    expect(heard.map(({ sound }) => sound)).toEqual(["wire-crush", "sandbag"]);
  });

  test("a whole pack in the wire is a few rattles and not one for each", () => {
    const heard = cross(1, 36, Surface.Wire2, 2).filter(({ sound }) => sound === "wire-rattle");
    expect(heard.length).toBeGreaterThan(36);
    const mixer = new Mixer(24, new Map([["wire-rattle", [0.9, 0.9, 0.9]]]), () => 0.5);
    const here = { gain: 1, pan: 0, cutoff: 20_000 };
    const played = heard.filter(({ at }) => mixer.offer("wire-rattle", here, at, 0));
    // The pack takes a little over a second.
    expect(played.length).toBeGreaterThan(1);
    expect(played.length).toBeLessThan(6);
  });

  test("engines run, louder on the move, and creatures only scuttle when they run", () => {
    const { cues, moved } = listener();
    const at = (x: number) =>
      frame([
        { id: 1, kind: 0, x },
        { id: 2, kind: 1, x },
        { id: 3, kind: 2, x },
        { id: 4, kind: 3, x: 50 },
      ]);
    cues.frame(at(0), 0.1, []);
    moved.length = 0;
    cues.frame(at(0.5), 0.1, []);
    expect(moved.map(({ loop }) => loop)).toEqual(["scuttle", "engine-light", "engine-heavy"]);
    expect(moved[1]?.speed).toBeCloseTo(5);
    expect(moved[2]?.speed).toBe(0);
    moved.length = 0;
    cues.frame(at(0.5), 0.1, []);
    expect(moved.map(({ loop }) => loop)).toEqual(["engine-light", "engine-heavy"]);
  });

  test("whoever has just appeared has not come from anywhere", () => {
    const { cues, moved } = listener();
    cues.frame(frame([{ id: 1, kind: 2, x: 0 }]), 0.1, []);
    cues.frame(
      frame([
        { id: 1, kind: 2, x: 0 },
        { id: 2, kind: 2, x: 90 },
      ]),
      0.1,
      [],
    );
    expect(moved.every(({ speed }) => speed === 0)).toBe(true);
  });

  test("a running pack shrieks now and then", () => {
    const { cues, sounds } = listener();
    let x = 0;
    for (let i = 0; i < 60 * 20; i++) {
      x += 0.1;
      cues.frame(frame([{ id: 1, kind: 1, x }]), 1 / 60, []);
    }
    expect(new Set(sounds())).toEqual(new Set(["shriek"]));
    expect(sounds().length).toBeLessThan(5);
  });

  test("nobody is heard who is in a tunnel", () => {
    const { cues, moved, sounds } = listener();
    for (let i = 0; i < 60 * 20; i++) {
      cues.frame(frame([{ id: 1, kind: 1, x: 0.1 * i, bits: BELOW }]), 1 / 60, []);
    }
    expect(moved).toEqual([]);
    expect(sounds()).toEqual([]);
  });

  test("a creature that digs a tunnel is heard with each of its shovels", () => {
    const { cues, sounds } = listener();
    pass(cues, 10 * ROUND_SECONDS, frame([{ id: 1, kind: 5, x: 5, bits: WORKING }]));
    expect(new Set(sounds())).toEqual(new Set(["dig"]));
    expect(sounds()).toHaveLength(20);
    // Nobody hears how a nest is made out of one.
    const other = listener();
    pass(other.cues, 5, frame([{ id: 1, kind: 1, x: 5, bits: WORKING }]));
    expect(other.sounds()).toEqual([]);
  });

  test("the ground rumbles where a tunnel is opened from below, and gives way in the end", () => {
    const { cues, said, sounds } = listener();
    const heave = { x: 30, z: 40, part: 0.1, clods: 2, shakes: 0, bursts: false };
    cues.heave([heave]);
    expect(sounds()).toEqual([]);
    cues.heave([{ ...heave, shakes: 0.4 }]);
    cues.heave([{ ...heave, shakes: 1 }]);
    expect(new Set(sounds())).toEqual(new Set(["explosion-far", "dig"]));
    const rumbles = said.filter(({ sound }) => sound === "explosion-far");
    expect(rumbles[0]).toMatchObject({ x: 30, z: 40 });
    expect(rumbles[1]?.level).toBeGreaterThan(rumbles[0]?.level ?? 1);
    // A shell far away is louder.
    expect(rumbles[1]?.level).toBeLessThan(0.7);
    cues.heave([{ ...heave, bursts: true }]);
    expect(sounds().at(-1)).toBe("collapse");
  });
});
