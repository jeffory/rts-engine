import { readFile } from "node:fs/promises";
import { describe, expect, test } from "vitest";
import { choiceAt, GROUPS, type Group, groupOf, nextGroup, offered, onlyOne } from "./buildings.ts";
import { WISHES } from "./keys.ts";
import { LAID } from "./line-works.ts";
import { BUILDINGS, MARKS } from "./sight/pictures.ts";

const file = new URL("../../data/structures.json", import.meta.url);
const data: Record<string, { grows?: boolean }> = JSON.parse(await readFile(file, "utf8"));
/** What grows by itself is nothing for engineers. */
const built = Object.keys(data).filter((name) => !data[name]?.grows);
const laid = LAID.map(({ name }) => name);
const kinds = [...built, ...laid];
const all = GROUPS.flatMap(({ choices }) => choices);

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
    const used = all.map(({ key }) => key);
    expect(used).not.toContain("");
    expect(new Set([...used, ...taken]).size).toBe(used.length + taken.length);
  });

  test("is only what the battle allows, and no group is empty", () => {
    const only = (names: readonly string[]) => ({
      structures: built.map((name) => ({ name, may_build: names.includes(name) })),
      may_lay: laid.filter((name) => names.includes(name)),
    });
    const bunker = { kind: "bunker", key: "KeyZ" };
    expect(offered(only(["bunker"]))).toEqual([{ name: "Defence", choices: [bunker] }]);
    const both = offered(only(["low_wall", "bunker"]));
    expect(both).toEqual([
      { name: "Defence", choices: [bunker, { kind: "low_wall", key: "KeyM" }] },
    ]);
    expect(offered(only(kinds))).toEqual(GROUPS);
    expect(offered(only([]))).toEqual([]);
  });

  test("is only what the side builds in a match", () => {
    const structures = ["barracks", "bunker"].map((name) => ({ name, may_build: true }));
    const only = offered({ structures, may_lay: [] }, { builds: [{ structure: 1 }] });
    expect(only.map(({ name }) => name)).toEqual(["Defence"]);
  });

  test("needs no choice if a side has only one building, and nobody who lays lines", () => {
    const structures = ["barracks", "nest", "hive"].map((name) => ({ name, may_build: true }));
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

describe("choosing", () => {
  const [base, army, defence] = GROUPS;

  test("goes by the key, whichever group is shown", () => {
    expect(choiceAt(GROUPS, "KeyT")?.kind).toBe("barracks");
    expect(choiceAt(GROUPS, "Digit1")?.kind).toBe("command_post");
    expect(choiceAt([base as Group], "KeyT")).toBeUndefined();
    expect(choiceAt(GROUPS, "")).toBeUndefined();
    expect(groupOf(GROUPS, "barracks")).toBe(army);
  });

  test("goes round the groups both ways", () => {
    expect(nextGroup(GROUPS, base, 1)).toBe(army);
    expect(nextGroup(GROUPS, defence, 1)).toBe(base);
    expect(nextGroup(GROUPS, base, -1)).toBe(defence);
    expect(nextGroup([], undefined, 1)).toBeUndefined();
  });
});
