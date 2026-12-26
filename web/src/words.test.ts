import { expect, test } from "vitest";
import { clock, count, label, listed, short } from "./words.ts";

test("kinds of units have names that can be read", () => {
  expect(label("rifle_squad", 1)).toBe("Rifle squad");
  expect(label("rifle_squad", 3)).toBe("Rifle squads");
  // These have a better name than the one in the data.
  expect(label("light_vehicle", 1)).toBe("Scout car");
  expect(label("heavy_vehicle", 2)).toBe("Tanks");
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

test("times are written as minutes and seconds", () => {
  expect([0, 9, 75, 600].map(clock)).toEqual(["0:00", "0:09", "1:15", "10:00"]);
});
