import { describe, expect, test } from "vitest";
import type { UnitKind } from "../sim/module.ts";
import type { Actor, Figures } from "./figures.ts";
import { Passages, type Traveller } from "./passages.ts";
import type { Mouth } from "./passing.ts";

const FRAME = 1 / 60;
const flat = { heightAt: () => 0, dugAt: () => 0, wallNear: () => undefined } as never;
const DIGGER = { uses_tunnels: true, radius_cm: 150 } as unknown as UnitKind;
const SOLDIER = { uses_tunnels: false, radius_cm: 40 } as unknown as UnitKind;
/** It faces north, so its doorstep has the smaller z. */
const MOUTH: Mouth = { id: 1, owner: 0, x: 50, z: 50, heading: 0, door: { x: 50, z: 46.5 } };
const THEIRS: Mouth = { ...MOUTH, id: 2, owner: 1, x: 80, door: { x: 80, z: 46.5 } };

const actor = {
  doing: "walk",
  fire() {},
  advance() {},
  pose: () => 0,
} as unknown as Actor<unknown>;
const figures = { tall: 2 } as Figures<unknown>;
const traveller = (more: Partial<Traveller> = {}): Traveller => ({
  ...{ actor, figures, owner: 0, kind: DIGGER, x: 50, z: 45, heading: Math.PI, pace: 4 },
  ...more,
});
function passages(player = 0): { all: Passages; told: string[] } {
  const all = new Passages(player);
  const told: string[] = [];
  all.onPass = (_x, _z, _tall, how) => told.push(how);
  all.begin([MOUTH, THEIRS]);
  return { all, told };
}

describe("tunnels", () => {
  test("take in whoever is at a mouth of their own, and nobody else", () => {
    const { all, told } = passages();
    expect(all.goesIn(traveller())).toBe(true);
    expect(all.goesIn(traveller({ owner: 1 }))).toBe(false);
    expect(all.goesIn(traveller({ z: 30 }))).toBe(false);
    expect(all.goesIn(traveller({ kind: SOLDIER }))).toBe(false);
    expect(all.goesIn(traveller({ actor: undefined }))).toBe(false);
    expect(all.divers.length).toBe(1);
    expect(told).toEqual(["in"]);
    for (let t = 0; t < 3; t += FRAME) all.advance(flat, FRAME);
    expect(all.divers.length).toBe(0);
  });

  test("let those out at the mouth who have been below", () => {
    const { all, told } = passages();
    const at = { x: 50, z: 46.5, heading: 0 };
    all.isBelow(7);
    expect(all.comesUp(7, { ...at, owner: 0, kind: DIGGER, tall: 2 })).toBe("mouth");
    expect(told).toEqual(["out"]);
    const first = all.place(7, at.x, at.z, 0);
    expect(first?.deep).toBeGreaterThan(2);
    let seconds = 0;
    for (; all.place(7, at.x, at.z - 4, FRAME); seconds += FRAME) expect(seconds).toBeLessThan(5);
    expect(seconds).toBeGreaterThan(0.5);
    // Once is enough.
    expect(all.comesUp(7, { ...at, owner: 0, kind: DIGGER, tall: 2 })).toBeUndefined();
  });

  test("are not needed by those who dig themselves out", () => {
    const { all, told } = passages();
    const at = { x: 20, z: 20, heading: 0, owner: 0, kind: DIGGER, tall: 2 };
    expect(all.comesUp(7, at)).toBeUndefined();
    all.isBelow(7);
    expect(all.comesUp(7, at)).toBe("ground");
    expect(told).toEqual(["up"]);
    expect(all.place(7, 20, 20, FRAME)).toBeUndefined();
  });

  test("of others show who comes out right at the doorstep, as nobody says that they were below", () => {
    const { all } = passages();
    const at = { x: 80, z: 46.4, heading: 0, owner: 1, kind: DIGGER, tall: 2 };
    expect(all.comesUp(3, at)).toBe("mouth");
    // Those have only come into sight.
    expect(all.comesUp(4, { ...at, heading: 2 })).toBeUndefined();
    expect(all.comesUp(5, { ...at, z: 43 })).toBeUndefined();
    expect(all.comesUp(6, { ...at, kind: SOLDIER })).toBeUndefined();
    // The player's own are known to have been below. Whoever is new there has hatched.
    expect(all.comesUp(8, { ...at, x: 50, owner: 0 })).toBeUndefined();
  });

  test("forget everybody for a new battle", () => {
    const { all } = passages();
    all.isBelow(7);
    all.goesIn(traveller());
    all.clear();
    expect(all.divers.length).toBe(0);
    const at = { x: 50, z: 46.5, heading: 0, owner: 0, kind: DIGGER, tall: 2 };
    expect(all.comesUp(7, at)).toBeUndefined();
  });
});
