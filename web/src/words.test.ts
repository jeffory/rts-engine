import { expect, test } from "vitest";
import type { Obstacle } from "./sim/obstacle.ts";
import {
  amount,
  another,
  areOrIs,
  clock,
  count,
  counted,
  inTheWay,
  label,
  listed,
  needed,
  one,
  short,
  waitsFor,
  within,
} from "./words.ts";

test("kinds of units have names that can be read", () => {
  expect(label("rifle_squad", 1)).toBe("Rifle squad");
  expect(label("rifle_squad", 3)).toBe("Rifle squads");
  // These have a better name than the one in the data.
  expect(label("light_vehicle", 1)).toBe("Scout car");
  expect(label("heavy_vehicle", 2)).toBe("Tanks");
  expect(label("machine_gun_squad", 2)).toBe("Machine gun teams");
  expect(count(2, "heavy_vehicle")).toBe("2 tanks");
});

test("mines are chosen as a field of them", () => {
  expect(label("mines", 1)).toBe("Minefield");
});

test("tank traps are always several", () => {
  const [traps, station] = [{ name: "tank_traps" }, { name: "aid_station" }];
  expect([label("tank_traps", 1), label("tank_traps", 2)]).toEqual(["Tank traps", "Tank traps"]);
  expect([one(traps), one(station)]).toEqual(["tank traps", "an aid station"]);
  expect([another(traps), another(station)]).toEqual(["more tank traps", "another aid station"]);
});

test("what has to stand first is counted, or has an article where that sounds right", () => {
  expect(needed(1, "barracks")).toBe("barracks");
  expect(needed(1, "tank_works")).toBe("tank works");
  expect(needed(1, "motor_pool")).toBe("a motor pool");
  expect(needed(1, "armoury")).toBe("an armoury");
  expect(needed(2, "nest")).toBe("2 nests");
});

test("short names leave out what the picture says", () => {
  expect(short("machine_gun_squad")).toBe("Machine gun");
  expect(short("carver_pack")).toBe("Carver");
  expect(short("hand_squad")).toBe("Hand");
  expect(short("driller_team")).toBe("Driller");
  expect(short("brood_carrier")).toBe("Carrier");
  expect(short("heavy_vehicle")).toBe("Tank");
});

test("units of several kinds are listed", () => {
  const kinds = [{ name: "rifle_squad" }, { name: "heavy_vehicle" }];
  const units = [
    { kind: 0, count: 2 },
    { kind: 1, count: 1 },
  ];
  expect(listed(units, kinds)).toBe("2 rifle squads, 1 tank");
});

test("whoever is in the way is named, with what will come of it", () => {
  const kinds = [{ name: "engineer_squad" }, { name: "heavy_vehicle" }];
  const said = (why: Obstacle["why"], kind = 1) => {
    return [inTheWay, waitsFor].map((words) => words({ why, kind }, kinds));
  };
  expect(said("leaves")).toEqual([
    "A tank is in the way and will move",
    "Waiting for a tank to move",
  ]);
  expect(said("leaves", 0)[1]).toBe("Waiting for an engineer squad to move");
  expect(said("stuck")).toEqual(Array(2).fill("A tank in the way cannot get out"));
  expect(said("enemy")).toEqual(Array(2).fill("An enemy tank is in the way"));
  expect(said("wreck", -1)).toEqual(Array(2).fill("A wreck is in the way"));
});

test("single units are counted by their kind", () => {
  expect(counted([{ kind: 1 }, { kind: 0 }, { kind: 1 }])).toEqual([
    { kind: 1, count: 2 },
    { kind: 0, count: 1 },
  ]);
});

test("places have names of their own, with or without an article", () => {
  expect(["The crossing", "East quarry"].map(within)).toEqual(["the crossing", "the East quarry"]);
  const names = ["Old pumps", "The crossing", "Mountain pass", "Main campus"];
  expect(names.map(areOrIs)).toEqual(["are", "is", "is", "is"]);
});

test("times are written as minutes and seconds", () => {
  expect([0, 9, 75, 600].map(clock)).toEqual(["0:00", "0:09", "1:15", "10:00"]);
});

test("large sums are easy to read", () => {
  expect([0, 340, 1240, 12000].map(amount)).toEqual(["0", "340", "1,240", "12,000"]);
});

test("a name that ends like several gets no other s", () => {
  expect(label("barracks", 2)).toBe("Barracks");
  expect(count(2, "tank_works")).toBe("2 tank works");
});
