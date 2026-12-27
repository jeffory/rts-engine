import { expect, test } from "vitest";
import type { UnitKind } from "../sim/module.ts";
import { lastOf } from "./orders.ts";

const kind = (fires_at_places: boolean, throws: boolean) =>
  ({
    fires_at_places,
    grenades: throws ? { range_cm: 2500, blast_cm: 300, wait_s: 45 } : null,
  }) as UnitKind;
const [RIFLES, MORTAR, ENGINEERS] = [kind(false, true), kind(true, false), kind(false, false)];

test("the last order is a grenade for rifle squads, and firing at a place if a gun is with them", () => {
  expect(lastOf([RIFLES])).toBe("grenade");
  expect(lastOf([RIFLES, ENGINEERS])).toBe("grenade");
  expect(lastOf([MORTAR])).toBe("fire");
  expect(lastOf([RIFLES, MORTAR])).toBe("fire");
  expect(lastOf([ENGINEERS])).toBe("fire");
});
