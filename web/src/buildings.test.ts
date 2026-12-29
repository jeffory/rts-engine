import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import {
  choiceAt,
  followers,
  GROUPS,
  type Group,
  groupOf,
  nextGroup,
  offered,
  onlyOne,
} from "./buildings.ts";
import { WISHES } from "./keys.ts";
import { LAID } from "./line-works.ts";
import { BUILDINGS, MARKS } from "./sight/pictures.ts";

const file = new URL("../../data/structures.json", import.meta.url);
const data: Record<string, { grows?: boolean; only_in_matches?: boolean }> = JSON.parse(
  await readFile(file, "utf8"),
);
/** What grows by itself is nothing for engineers. */
const built = Object.keys(data).filter((name) => !data[name]?.grows);
/** What the sides build, and what they need for that. */
const sides: Record<
  string,
  { builds: Record<string, number>; needs?: Record<string, Record<string, number>> }
> = JSON.parse(await readFile(new URL("../../data/sides.json", import.meta.url), "utf8"));
const laid = LAID.map(({ name }) => name);
const kinds = [...built, ...laid];
const all = GROUPS.flatMap(({ choices }) => choices);
const structure = (name: string, may_build = true) => {
  return { name, may_build, only_in_matches: data[name]?.only_in_matches ?? false };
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
    const mine = built.filter((name) => data[name]?.only_in_matches);
    const side = { builds: mine.map((name) => ({ structure: built.indexOf(name) })) };
    for (const groups of [
      offered({ structures, may_lay: laid }),
      offered({ structures, may_lay: [] }, side),
    ]) {
      const used = groups.flatMap(({ choices }) => choices.map(({ key }) => key));
      expect(used.length).toBeGreaterThan(2);
      expect(new Set([...used, ...taken]).size).toBe(used.length + taken.length);
    }
  });

  test("is only what the battle allows, and no group is empty", () => {
    const only = (names: readonly string[]) => ({
      structures: built.map((name) => structure(name, names.includes(name))),
      may_lay: laid.filter((name) => names.includes(name)),
    });
    const bunker = { kind: "bunker", key: "KeyZ" };
    expect(offered(only(["bunker"]))).toEqual([{ name: "Defence", choices: [bunker] }]);
    const both = offered(only(["low_wall", "bunker"]));
    expect(both).toEqual([
      { name: "Defence", choices: [bunker, { kind: "low_wall", key: "KeyM" }] },
    ]);
    // What only a match has is in none of these.
    expect(offered(only(kinds))).toEqual(GROUPS.filter(({ name }) => name !== "Mine"));
    expect(offered(only([]))).toEqual([]);
  });

  test("is only what the side builds in a match", () => {
    const structures = ["barracks", "shift_house"].map((name) => structure(name));
    const only = offered({ structures, may_lay: [] }, { builds: [{ structure: 1 }] });
    expect(only.map(({ name }) => name)).toEqual(["Mine"]);
  });

  test("needs no choice if a side has only one building, and nobody who lays lines", () => {
    const structures = ["barracks", "nest", "hive"].map((name) => structure(name));
    const battle = { structures, may_lay: ["wire"] };
    const side = { builds: [{ structure: 1 }] };
    expect(onlyOne(battle, side, false)).toBe(1);
    expect(onlyOne(battle, side, true)).toBeUndefined();
    expect(onlyOne({ ...battle, may_lay: [] }, side, true)).toBe(1);
    expect(onlyOne(battle, undefined, false)).toBeUndefined();
    const more = { builds: [{ structure: 1 }, { structure: 0 }] };
    expect(onlyOne(battle, more, false)).toBeUndefined();
  });

  test("leaves out what the page cannot lay yet", () => {
    expect(offered({ structures: [], may_lay: ["moat"] })).toEqual([]);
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
    [...followers(offered({ structures, may_lay: [] }, side), structures, side)].toSorted();

  test("follows it in the row, and those without needs follow nobody", () => {
    expect(follow(chain)).toEqual(["motor_pool", "tank_works"]);
    expect(follow({ builds: chain.builds.map((one) => ({ ...one, needs: [] })) })).toEqual([]);
  });

  test("follows only what is right before it", () => {
    const [first, , , last] = chain.builds;
    if (!first || !last) throw new Error("there are four");
    expect(follow({ builds: [first, { ...last, needs: needs(barracks) }] })).toEqual([
      "tank_works",
    ]);
    const skips = { ...last, needs: needs(barracks) };
    const middle = { structure: pool, needs: [] };
    expect(follow({ builds: [first, middle, skips] })).toEqual([]);
  });

  test("is right behind that one, for every side that chooses from a row", () => {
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
      const waits = side.builds.filter(({ needs }) => needs.length > 0);
      const found = followers(offered({ structures: all, may_lay: [] }, side), all, side);
      expect(found.size, name).toBe(waits.length);
    }
  });
});

describe("choosing", () => {
  /** What is never offered together with "Mine", which has keys of the same row. */
  const together = GROUPS.filter(({ name }) => name !== "Mine");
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
