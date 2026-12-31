import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import {
  atOnce,
  type Crew,
  choiceAt,
  followers,
  GROUPS,
  type Group,
  groupOf,
  nextGroup,
  offered,
  putsUp,
} from "./buildings.ts";
import { WISHES } from "./keys.ts";
import { LAID } from "./line-works.ts";
import { BUILDINGS, MARKS } from "./sight/pictures.ts";

const file = new URL("../../data/structures.json", import.meta.url);
const data: Record<string, { grows?: boolean; only_in_matches?: boolean }> = JSON.parse(
  await readFile(file, "utf8"),
);
/** What the sides build, and what they need for that. */
const sides: Record<
  string,
  { builds: Record<string, number>; needs?: Record<string, Record<string, number>> }
> = JSON.parse(await readFile(new URL("../../data/sides.json", import.meta.url), "utf8"));
/** What grows by itself is nothing for engineers, and only there if a side has it. */
const grown = (name: string) => data[name]?.grows === true;
const built = Object.keys(data).filter(
  (name) => !grown(name) || Object.values(sides).some(({ builds }) => name in builds),
);
const laid = LAID.map(({ name }) => name);
const kinds = [...built, ...laid];
const all = GROUPS.flatMap(({ choices }) => choices);
const structure = (name: string, may_build = true) => {
  const { only_in_matches = false } = data[name] ?? {};
  return { name, may_build, only_in_matches, grows: grown(name) };
};

describe("what engineers can put up", () => {
  test("is everything that there is, once", () => {
    expect(kinds.length).toBeGreaterThan(10);
    expect(all.map(({ kind }) => kind).toSorted()).toEqual(kinds.toSorted());
  });

  test("has a sign and a picture each", () => {
    for (const kind of kinds) {
      const file = kind.replaceAll("_", "-");
      expect(MARKS[`./marks/${file}.svg`], kind).toContain("<svg");
      expect(BUILDINGS[`./buildings/${file}.webp`], kind).toBeDefined();
    }
  });

  test("has a key each, and none that is needed meanwhile", () => {
    const needed = ["forward", "left", "back", "right", "turnLeft", "turnRight"] as const;
    const others = [...needed, "bunker", "pause", "kind", "away"] as const;
    const taken = others.map((wish) => WISHES[wish].key);
    expect(all.map(({ key }) => key)).not.toContain("");
    // No side has the buildings of another one.
    const structures = built.map((name) => structure(name));
    const matches = Object.values(sides).map(({ builds }) =>
      offered({ structures, may_lay: [] }, false, {
        builds: Object.keys(builds).map((name) => ({ structure: built.indexOf(name) })),
      }),
    );
    for (const groups of [offered({ structures, may_lay: laid }, true), ...matches]) {
      const used = groups.flatMap(({ choices }) => choices.map(({ key }) => key));
      expect(used.length).toBeGreaterThan(1);
      expect(new Set([...used, ...taken]).size).toBe(used.length + taken.length);
    }
  });

  test("is only what the battle allows, and no group is empty", () => {
    const only = (names: readonly string[]) => ({
      structures: built.map((name) => structure(name, names.includes(name))),
      may_lay: laid.filter((name) => names.includes(name)),
    });
    const bunker = { kind: "bunker", key: "KeyZ" };
    expect(offered(only(["bunker"]), true)).toEqual([{ name: "Defence", choices: [bunker] }]);
    const both = offered(only(["low_wall", "bunker"]), true);
    expect(both).toEqual([
      { name: "Defence", choices: [bunker, { kind: "low_wall", key: "KeyM" }] },
    ]);
    // What only a match has is in none of these.
    const matches = ["Mine", "Brood"];
    const usual = GROUPS.filter(({ name }) => !matches.includes(name));
    expect(offered(only(kinds), true)).toEqual(usual);
    expect(offered(only([]), true)).toEqual([]);
  });

  test("is only what the side builds in a match", () => {
    const structures = ["barracks", "shift_house"].map((name) => structure(name));
    const only = offered({ structures, may_lay: [] }, false, { builds: [{ structure: 1 }] });
    expect(only.map(({ name }) => name)).toEqual(["Mine"]);
  });

  test("needs no choice if a side has only one building, and nobody who lays lines", () => {
    const structures = ["barracks", "nest", "hive"].map((name) => structure(name));
    const battle = { structures, may_lay: ["wire"] };
    const side = { builds: [{ structure: 1 }] };
    const only = { structure: 1, alone: true };
    expect(atOnce(battle, side, false)).toEqual(only);
    expect(atOnce(battle, side, true)).toBeUndefined();
    expect(atOnce({ ...battle, may_lay: [] }, side, true)).toEqual(only);
    expect(atOnce(battle, undefined, false)).toBeUndefined();
    const more = { builds: [{ structure: 1 }, { structure: 0 }] };
    expect(atOnce(battle, more, false)).toBeUndefined();
    expect(atOnce(battle, { builds: [] }, false)).toBeUndefined();
  });

  test("begins with the first in the row if all of it grows, and the row is there for the others", () => {
    // The data have them in the order of their names, and the nest comes first all the same.
    const structures = ["larder", "nest"].map((name) => structure(name));
    const side = { builds: [{ structure: 0 }, { structure: 1 }] };
    const battle = { structures, may_lay: ["wire"] };
    expect(atOnce(battle, side, false)).toEqual({ structure: 1, alone: false });
    const [row, ...others] = offered({ ...battle, may_lay: [] }, false, side);
    expect(row?.choices.map(({ kind }) => kind)).toEqual(["nest", "larder"]);
    expect(others).toEqual([]);
  });

  test("has the mouths of tunnels for those who dig them, and the rest for the others", () => {
    const named = (name: string) => structure(name);
    const structures = [
      ...["larder", "nest"].map((name) => ({ ...named(name), tunnel: false })),
      { ...named("tunnel_mouth"), grows: false, tunnel: true },
    ];
    const side = { builds: [{ structure: 0 }, { structure: 1 }, { structure: 2 }] };
    const battle = { structures, may_lay: [] };
    const kinds = (crew?: Crew) =>
      offered(battle, false, side, crew).flatMap(({ choices }) => choices.map(({ kind }) => kind));
    const [digger, carrier] = [
      { tunnels: true, others: false },
      { tunnels: false, others: true },
    ];
    expect(kinds(digger)).toEqual(["tunnel_mouth"]);
    expect(kinds(carrier)).toEqual(["nest", "larder"]);
    expect(kinds({ tunnels: true, others: true })).toEqual(["nest", "larder", "tunnel_mouth"]);
    expect(kinds()).toEqual(["nest", "larder", "tunnel_mouth"]);
    expect(atOnce(battle, side, false, digger)).toEqual({ structure: 2, alone: true });
    expect(atOnce(battle, side, false, carrier)).toEqual({ structure: 1, alone: false });
    expect(atOnce(battle, side, false)).toBeUndefined();
    // Whoever cannot build has the usual one on a button that does nothing.
    const nobody = { tunnels: false, others: false };
    expect(atOnce(battle, side, false, nobody)).toEqual({ structure: 1, alone: false });
  });

  test("is put up by those who dig if it is a tunnel, and by nobody else of them", () => {
    const [engineers, delver, rifles] = [
      { can_build: true },
      { can_build: true, digs_tunnels: true },
      { can_build: false },
    ];
    const [mouth, nest] = [{ tunnel: true }, { tunnel: false }];
    expect([engineers, delver, rifles].map((unit) => putsUp(unit, mouth))).toEqual([
      false,
      true,
      false,
    ]);
    expect([engineers, delver, rifles].map((unit) => putsUp(unit, nest))).toEqual([
      true,
      false,
      false,
    ]);
  });

  test("leaves out what the page cannot lay yet", () => {
    expect(offered({ structures: [], may_lay: ["moat"] }, true)).toEqual([]);
  });

  test("has no lines for builders who do not dig", () => {
    const structures = ["nest", "larder"].map((name) => structure(name));
    const side = { builds: [{ structure: 0 }, { structure: 1 }] };
    const names = (digs: boolean) =>
      offered({ structures, may_lay: laid }, digs, side).map(({ name }) => name);
    expect(names(true)).toEqual(["Brood", "Defence"]);
    expect(names(false)).toEqual(["Brood"]);
  });
});

describe("a building that needs another one", () => {
  const structures = ["barracks", "bunker", "motor_pool", "tank_works", "shift_house"].map((name) =>
    structure(name),
  );
  const [barracks, bunker, pool, works] = [0, 1, 2, 3];
  const needs = (structure: number) => [{ structure, count: 1 }];
  const chain = {
    builds: [
      { structure: barracks, needs: [] },
      { structure: bunker, needs: [] },
      { structure: pool, needs: needs(barracks) },
      { structure: works, needs: needs(pool) },
    ],
  };
  const follow = (side: Parameters<typeof followers>[2]) =>
    [...followers(offered({ structures, may_lay: [] }, false, side), structures, side)].toSorted();

  test("follows it in the row, and those without needs follow nobody", () => {
    expect(follow(chain)).toEqual([
      ["motor_pool", 1],
      ["tank_works", 1],
    ]);
    expect(follow({ builds: chain.builds.map((one) => ({ ...one, needs: [] })) })).toEqual([]);
  });

  test("follows the one that it needs, whatever stands between them", () => {
    const [first, , , last] = chain.builds;
    if (!first || !last) throw new Error("there are four");
    const works = { ...last, needs: needs(barracks) };
    expect(follow({ builds: [first, works] })).toEqual([["tank_works", 1]]);
    // One building can open two others.
    const middle = { structure: pool, needs: needs(barracks) };
    expect(follow({ builds: [first, middle, works] })).toEqual([
      ["motor_pool", 1],
      ["tank_works", 2],
    ]);
    // Never what is further right.
    const turned = [
      { structure: barracks, needs: needs(pool) },
      { structure: pool, needs: [] },
    ];
    expect(follow({ builds: turned })).toEqual([]);
  });

  test("stands behind that one, for every side that chooses from a row", () => {
    const all = Object.keys(data).map((name) => ({ ...structure(name), name }));
    const at = (name: string) => all.findIndex((one) => one.name === name);
    for (const [name, { builds, needs = {} }] of Object.entries(sides)) {
      const side = {
        builds: Object.keys(builds).map((kind) => ({
          structure: at(kind),
          needs: Object.entries(needs[kind] ?? {}).map(([first, count]) => ({
            structure: at(first),
            count,
          })),
        })),
      };
      // What is needed for a defence is in another row, and is only said in words.
      const guards = GROUPS.find((group) => group.name === "Defence")?.choices ?? [];
      const isInRow = ({ structure }: { structure: number }) =>
        guards.every(({ kind }) => kind !== all[structure]?.name);
      const waits = side.builds.filter((one) => one.needs.length > 0 && isInRow(one));
      const found = followers(offered({ structures: all, may_lay: [] }, false, side), all, side);
      expect(found.size, name).toBe(waits.length);
    }
  });
});

describe("choosing", () => {
  /** What is never offered together with these two, which have keys of the same row. */
  const together = GROUPS.filter(({ name }) => name !== "Mine" && name !== "Brood");
  const [base, army, defence] = together;

  test("goes by the key, whichever group is shown", () => {
    expect(choiceAt(together, "KeyT")?.kind).toBe("barracks");
    expect(choiceAt(together, "Digit1")?.kind).toBe("command_post");
    expect(choiceAt([base as Group], "KeyT")).toBeUndefined();
    expect(choiceAt(GROUPS, "")).toBeUndefined();
    expect(groupOf(GROUPS, "barracks")).toBe(army);
  });

  test("goes round the groups both ways", () => {
    expect(nextGroup(together, base, 1)).toBe(army);
    expect(nextGroup(together, defence, 1)).toBe(base);
    expect(nextGroup(together, base, -1)).toBe(defence);
    expect(nextGroup([], undefined, 1)).toBeUndefined();
  });
});
