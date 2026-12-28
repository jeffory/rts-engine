import { expect, test } from "vitest";
import { metIn, ownKinds } from "./kinds.ts";
import type { MatchSide, UnitKind } from "./module.ts";

const unit_kinds = [
  { name: "engineers", only_in_matches: false },
  { name: "carrier", only_in_matches: true },
  { name: "beasts", only_in_matches: false },
] as UnitKind[];
const side = (player: number, units: number[]) =>
  ({
    player,
    computer: player > 0,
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
  const met = metIn({ unit_kinds, skirmish: { sides } });
  expect([0, 1, 2].map(met.unit)).toEqual([false, true, true]);
  expect([3, 4, 5].map(met.structure)).toEqual([false, true, true]);
});

test("somebody else is met even if no computer plays for them", () => {
  const sides = [side(0, [0]), { ...side(1, [1]), computer: false }];
  const met = metIn({ unit_kinds, skirmish: { sides } });
  expect([0, 1, 2].map(met.unit)).toEqual([false, true, false]);
  expect([3, 4].map(met.structure)).toEqual([false, true]);
});

test("in other battles the player may meet all but those who only come in a match", () => {
  const met = metIn({ unit_kinds, skirmish: null });
  expect([0, 1, 2].map(met.unit)).toEqual([true, false, true]);
  expect(met.structure(3)).toBe(true);
});

test("in other battles nobody has those who only come in a match", () => {
  expect(names(ownKinds({ unit_kinds, skirmish: null }))).toEqual(["engineers", "beasts"]);
});
