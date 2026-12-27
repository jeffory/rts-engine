import { expect, test } from "vitest";
import type { UnitKind } from "../sim/module.ts";
import { canDo, lastOf, neverUsed } from "./orders.ts";

const kind = (more: Partial<UnitKind>) =>
  ({
    digs: false,
    can_build: false,
    used_up: false,
    falls_back: true,
    smoke: false,
    fires_at_places: false,
    grenades: null,
    weapons: [[0, 1]],
    ...more,
  }) as UnitKind;
const RIFLES = kind({ smoke: true, grenades: { range_cm: 2500, blast_cm: 300, wait_s: 45 } });
const MORTAR = kind({ smoke: true, fires_at_places: true });
const ENGINEERS = kind({ digs: true, can_build: true });
const PACK = kind({ falls_back: false });
const CARRIER = kind({ falls_back: false, can_build: true, used_up: true, weapons: [] });

test("the last order is a grenade for rifle squads, and firing at a place if a gun is with them", () => {
  expect(lastOf([RIFLES])).toBe("grenade");
  expect(lastOf([RIFLES, ENGINEERS])).toBe("grenade");
  expect(lastOf([MORTAR])).toBe("fire");
  expect(lastOf([RIFLES, MORTAR])).toBe("fire");
  expect(lastOf([ENGINEERS])).toBe("fire");
});

test("an order is for those who can do it", () => {
  const all = ["move", "attack", "patrol", "guard", "stop", "back", "trench", "structure"] as const;
  const able = (kind: UnitKind) => all.filter((order) => canDo(order, kind));
  expect(able(ENGINEERS)).toEqual(all);
  expect(able(RIFLES)).toEqual(["move", "attack", "patrol", "guard", "stop", "back"]);
  expect(able(PACK)).toEqual(["move", "attack", "patrol", "guard", "stop"]);
  // Without a weapon there is nothing to guard or to attack with.
  expect(able(CARRIER)).toEqual(["move", "stop", "structure"]);
});

test("what nobody on a side can ever do has no button at all", () => {
  expect(neverUsed([RIFLES, MORTAR, ENGINEERS])).toEqual([]);
  expect(neverUsed([PACK, CARRIER])).toEqual(["back", "trench", "smoke", "grenade", "fire"]);
  expect(neverUsed([PACK])).toContain("structure");
  // Nothing is known of the battle yet.
  expect(neverUsed([])).toEqual([]);
});
