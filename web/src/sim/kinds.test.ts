import { expect, test } from "vitest";
import { ownKinds } from "./kinds.ts";
import type { MatchSide, UnitKind } from "./module.ts";

const unit_kinds = [
  { name: "engineers", used_up: false },
  { name: "carrier", used_up: true },
  { name: "beasts", used_up: false },
] as UnitKind[];
const side = (player: number, units: number[]) =>
  ({
    player,
    computer: player > 0,
    trains: [{ structure: 0, units: units.map((unit) => ({ unit })) }],
  }) as MatchSide;
const names = (kinds: readonly UnitKind[]) => kinds.map(({ name }) => name);

test("in a match, a side has whom it can train", () => {
  const skirmish = { sides: [side(1, [1, 2]), side(0, [0])] };
  expect(names(ownKinds({ unit_kinds, skirmish }))).toEqual(["engineers"]);
  const swarm = { sides: [side(0, [1, 2])] };
  expect(names(ownKinds({ unit_kinds, skirmish: swarm }))).toEqual(["carrier", "beasts"]);
});

test("in other battles nobody has those who turn into a building", () => {
  expect(names(ownKinds({ unit_kinds, skirmish: null }))).toEqual(["engineers", "beasts"]);
});
