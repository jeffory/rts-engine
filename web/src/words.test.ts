import { expect, test } from "vitest";
import type { Obstacle } from "./sim/obstacle.ts";
import { clock, count, counted, inTheWay, label, listed, short, waitsFor } from "./words.ts";

test("kinds of units have names that can be read", () => {
  expect(label("rifle_squad", 1)).toBe("Rifle squad");
  expect(label("rifle_squad", 3)).toBe("Rifle squads");
  // These have a better name than the one in the data.
  expect(label("light_vehicle", 1)).toBe("Scout car");
  expect(label("heavy_vehicle", 2)).toBe("Tanks");
  expect(label("machine_gun_squad", 2)).toBe("Machine gun teams");
  expect(count(2, "heavy_vehicle")).toBe("2 tanks");
});

test("short names leave out what the picture says", () => {
  expect(short("machine_gun_squad")).toBe("Machine gun");
  expect(short("carver_pack")).toBe("Carver");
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

test("times are written as minutes and seconds", () => {
  expect([0, 9, 75, 600].map(clock)).toEqual(["0:00", "0:09", "1:15", "10:00"]);
});
