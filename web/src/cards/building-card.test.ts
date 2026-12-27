import { expect, test } from "vitest";
import type { Course, MatchSide, StructureKind, UnitKind } from "../sim/module.ts";
import { timeFor, useOf } from "./building-card.ts";

test("a squad builds faster than one person", () => {
  const rifles = { can_build: false, members: 8 };
  const engineers = { can_build: true, members: 4 };
  expect(timeFor({ build_s: 100 }, [rifles, engineers])).toBe("25 s for a squad of engineers");
  expect(timeFor({ build_s: 30 }, [engineers])).toBe("8 s for a squad of engineers");
});

test("only a match has a use for most of them, and only for whoever trains there", () => {
  const course = (unit: number) => ({ unit }) as Course;
  const side = {
    player: 0,
    computer: false,
    trains: [{ structure: 1, units: [0, 1].map(course) }],
  };
  const kinds = ["rifle_squad", "mortar_squad"].map((name) => ({ name })) as UnitKind[];
  const [bunker, barracks, depot] = [{ ports: [[0, 0, 0, 1]] }, { ports: [] }, { ports: [] }];
  const structures = [bunker, barracks, depot] as unknown as StructureKind[];
  const battle = { structures, unit_kinds: kinds, skirmish: null };
  const match = { ...battle, skirmish: { sides: [side as unknown as MatchSide] } };
  expect(useOf(0, battle)).toBe("");
  expect(useOf(1, battle)).toBe("So far it only stands in the way.");
  expect(useOf(1, match)).toBe("Trains rifle squads and mortar squads.");
  expect(useOf(2, match)).toBe("So far it only stands in the way.");
});
