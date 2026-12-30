import { expect, test } from "vitest";
import type { Course, MatchSide, StructureKind, UnitKind, WeaponKind } from "../sim/module.ts";
import { shotsOf, timeFor, useOf } from "./building-card.ts";

test("a squad builds faster than one person", () => {
  const rifles = { can_build: false, members: 8 };
  const engineers = { can_build: true, members: 4 };
  expect(timeFor({ build_s: 100 }, [rifles, engineers])).toBe("25 s for a squad of engineers");
  expect(timeFor({ build_s: 30 }, [engineers])).toBe("8 s for a squad of engineers");
});

test("what grows by itself takes as long as it takes, and whoever began it is gone", () => {
  const carrier = { name: "brood_carrier", can_build: true, used_up: true, members: 1 };
  expect(timeFor({ build_s: 25, grows: true }, [carrier])).toBe(
    "A brood carrier turns into it. It grows by itself in 25 s.",
  );
});

test("only whoever digs tunnels opens a mouth, and that is all it is for", () => {
  const carrier = { name: "brood_carrier", can_build: true, used_up: true, members: 1 };
  const delver = { name: "delver", can_build: true, digs_tunnels: true, members: 1 };
  expect(timeFor({ build_s: 12, tunnel: true }, [carrier, delver])).toBe(
    "Only a delver digs it, in 12 s.",
  );
  expect(timeFor({ build_s: 25, grows: true }, [delver, carrier])).toContain("A brood carrier");
  const structures = [
    { name: "tunnel_mouth", ports: [], tunnel: true },
  ] as unknown as StructureKind[];
  expect(useOf(0, { structures, unit_kinds: [], skirmish: null })).toBe("");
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

test("one that shoots says how far, and from when on", () => {
  const weapons = [{ name: "spikes", range_cm: 5000 }] as WeaponKind[];
  const gun = { weapon: 0, at_cm: [0, 0, 350] as [number, number, number], harms: [] };
  expect(shotsOf({ gun, grows: true }, weapons)).toBe(
    "Shoots spikes up to 50 m by itself, once it is grown.",
  );
  expect(shotsOf({ gun }, weapons)).toBe(
    "Shoots spikes up to 50 m by itself, once it is finished.",
  );
  expect(shotsOf({ gun: null }, weapons)).toBe("");
});
