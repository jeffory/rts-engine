import { expect, test } from "vitest";
import { isWatched, metIn, ownKinds } from "./kinds.ts";
import type { MatchSide, StructureKind, UnitKind } from "./module.ts";

const unit_kinds = [
  { name: "engineers", only_in_matches: false },
  { name: "carrier", only_in_matches: true },
  { name: "beasts", only_in_matches: false },
] as UnitKind[];
// Only the first of them can be held.
const structures = Array.from({ length: 9 }, (_, i) => ({
  ports: i === 0 ? [[0, 0, 0, 1]] : [],
})) as unknown as StructureKind[];
const side = (player: number, units: number[]) =>
  ({
    player,
    computer: player > 0,
    main: 6 + player,
    builds: [{ structure: 3 + player }],
    trains: [{ structure: 0, units: units.map((unit) => ({ unit })) }],
  }) as MatchSide;
const names = (kinds: readonly UnitKind[]) => kinds.map(({ name }) => name);

test("in a match, a side has whom it can train", () => {
  const skirmish = { sides: [side(1, [1, 2]), side(0, [0])] };
  expect(names(ownKinds({ unit_kinds, skirmish }))).toEqual(["engineers"]);
  const swarm = { sides: [side(0, [1, 2])] };
  expect(names(ownKinds({ unit_kinds, skirmish: swarm }))).toEqual(["carrier", "beasts"]);
});

test("in a match, the player meets only what the others can have", () => {
  const sides = [side(0, [0]), side(1, [1]), side(2, [2])];
  const met = metIn({ unit_kinds, structures, skirmish: { sides } });
  expect([0, 1, 2].map(met.unit)).toEqual([false, true, true]);
  expect([3, 4, 5].map(met.structure)).toEqual([false, true, true]);
  expect([6, 7, 8].map(met.structure), "what they fall with").toEqual([false, true, true]);
});

test("somebody else is met even if no computer plays for them", () => {
  const sides = [side(0, [0]), { ...side(1, [1]), computer: false }];
  const met = metIn({ unit_kinds, structures, skirmish: { sides } });
  expect([0, 1, 2].map(met.unit)).toEqual([false, true, false]);
  expect([3, 4].map(met.structure)).toEqual([false, true]);
});

test("a match is only watched if the computer plays every side of it", () => {
  const all = (...computers: boolean[]) => ({
    skirmish: { sides: computers.map((computer, i) => ({ ...side(i, []), computer })) },
  });
  expect(isWatched(all(true, true))).toBe(true);
  expect(isWatched(all(false, true))).toBe(false);
  expect(isWatched(all(false, false))).toBe(false);
  expect(isWatched({ skirmish: null })).toBe(false);
  expect(isWatched(undefined)).toBe(false);
});

test("in other battles the player may meet all but those who only come in a match", () => {
  const met = metIn({ unit_kinds, structures, skirmish: null });
  expect([0, 1, 2].map(met.unit)).toEqual([true, false, true]);
  // Buildings are only torn down in a match, so it is about those inside.
  expect([0, 3, 7].map(met.structure)).toEqual([true, false, false]);
});

test("in other battles nobody has those who only come in a match", () => {
  expect(names(ownKinds({ unit_kinds, skirmish: null }))).toEqual(["engineers", "beasts"]);
});
