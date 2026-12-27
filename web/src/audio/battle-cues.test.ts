import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import type { BattleEvent } from "../sim/snapshot.ts";
import { BattleCues } from "./battle-cues.ts";

const KINDS = [
  { name: "rifle_squad", radius_cm: 35, uses_cover: true },
  { name: "carver_pack", radius_cm: 45, uses_cover: false },
  { name: "light_vehicle", radius_cm: 150, uses_cover: false },
  { name: "heavy_vehicle", radius_cm: 190, uses_cover: false },
];
const WEAPONS = [
  { name: "rifle", blast_cm: 0, melee: false },
  { name: "machine_gun", blast_cm: 0, melee: false },
  { name: "tank_gun", blast_cm: 320, melee: false },
  { name: "mortar", blast_cm: 420, melee: false },
  { name: "blades", blast_cm: 0, melee: true },
  { name: "launcher", blast_cm: 150, melee: false },
];
const COMMON = { tick: 1, entity: 3, x: 10, z: 20 };
const WORKING = 1 << 24;

interface Said {
  sound: string;
  x: number;
  z: number;
  delay: number;
  level: number;
}

function listener() {
  const said: Said[] = [];
  const moved: { loop: string; x: number; z: number; speed: number }[] = [];
  const cues = new BattleCues(
    (sound, x, z, delay, level) => said.push({ sound, x, z, delay, level }),
    (loop, x, z, speed) => moved.push({ loop, x, z, speed }),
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

const shot = (weapon: number, hit: boolean): BattleEvent => ({
  ...COMMON,
  type: "shot",
  weapon,
  hit,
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

  test("blades cut and creatures shriek", () => {
    const { cues, sounds } = listener();
    cues.take([shot(4, true)]);
    expect(sounds()).toContain("slash");
    expect(sounds()).toContain("shriek");
    expect(sounds()).not.toContain("rifle");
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

  test("everyone dies in their own way, and bunkers fall down", () => {
    const { cues, sounds } = listener();
    const death = { ...COMMON, type: "death", weapon: 0, owner: 0, heading: 0 } as const;
    cues.take([0, 1, 2, 3].map((kind) => ({ ...death, kind })));
    cues.take([{ ...COMMON, type: "collapse", weapon: 255, kind: 0, heading: 0 }]);
    expect(sounds()).toEqual(["fall", "creature-death", "wreck", "wreck", "collapse"]);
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
    expect(new Set(sounds())).toEqual(new Set(["hammer", "timber"]));
    // Mending is, too. Beside one that is whole they must be digging.
    const other = listener();
    pass(other.cues, 20, now, [{ x: 8, z: 0, finished: true, health: 100 }]);
    expect(new Set(other.sounds())).toEqual(new Set(["dig"]));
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
});
