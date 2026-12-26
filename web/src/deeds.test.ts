import { describe, expect, test } from "vitest";
import { type Deed, deedsOf, firesAt, type Sent, type Under } from "./deeds.ts";
import type { Structure } from "./sim/structures.ts";
import type { Trench } from "./sim/trenches.ts";

const at = { x: 20, z: 30 };
const ground: Under = { at, enemy: undefined, structure: undefined, trench: undefined };
const bunker = (more: Partial<Structure> = {}): Structure => ({
  id: 3,
  owner: 0,
  kind: 0,
  x: 21,
  z: 31,
  heading: 0,
  floor: 1,
  health: 100,
  finished: true,
  garrison: undefined,
  obstacle: undefined,
  holder: undefined,
  inside: 0,
  ...more,
});
const trench = { id: 4, finished: false } as Trench;
const sent = (unit: number, more: Partial<Sent> = {}): Sent => ({
  unit,
  distance: unit,
  builds: false,
  enters: false,
  digs: false,
  ...more,
});
const engineers = sent(1, { builds: true, enters: true, digs: true });
const rifles = sent(2, { enters: true });
const tank = sent(3);
const ALL = [engineers, rifles, tank];

/** What a click does, and who does it. */
const said = (deeds: readonly Deed[]) => deeds.map(({ does, units }) => [does, ...units]);
const click = (under: Partial<Under>, units: readonly Sent[] = ALL, attacks = false) =>
  said(deedsOf({ ...ground, ...under }, units, attacks, 0));

describe("a click", () => {
  test("on the ground moves them, or lets them fight on the way", () => {
    expect(click({})).toEqual([["move", 1, 2, 3]]);
    expect(click({}, ALL, true)).toEqual([["attack-move", 1, 2, 3]]);
    expect(deedsOf(ground, [tank], false, 0)).toEqual([{ does: "move", units: [3], at }]);
  });

  test("with nobody selected, or beside the map, does nothing", () => {
    expect(click({}, [])).toEqual([]);
    expect(click({ enemy: 9 }, [])).toEqual([]);
    expect(click({ at: undefined })).toEqual([]);
  });

  test("on an enemy attacks him, whatever he stands on", () => {
    const structure = bunker();
    for (const attacks of [false, true]) {
      expect(click({ enemy: 9, structure, trench }, ALL, attacks)).toEqual([["attack", 1, 2, 3]]);
    }
    const [deed] = deedsOf({ ...ground, at: undefined, enemy: 9 }, ALL, false, 0);
    expect(deed).toEqual({ does: "attack", units: [1, 2, 3], target: 9 });
  });

  test("on a bunker sends the nearest in and the others beside it", () => {
    const structure = bunker();
    expect(click({ structure })).toEqual([
      ["enter", 1],
      ["move", 2, 3],
    ]);
    // They stop beside its middle, and do not look for a fight there.
    const [, others] = deedsOf({ ...ground, structure }, ALL, true, 0);
    expect(others).toEqual({ does: "move", units: [2, 3], at: { x: 21, z: 31 } });
    expect(click({ structure }, [tank])).toEqual([["move", 3]]);
  });

  test("on one that is damaged or not finished lets engineers work on it", () => {
    expect(click({ structure: bunker({ health: 60 }) })).toEqual([
      ["repair", 1],
      ["enter", 2],
      ["move", 3],
    ]);
    expect(click({ structure: bunker({ finished: false, health: 60 }) })).toEqual([
      ["build", 1],
      ["move", 2, 3],
    ]);
  });

  test("on one that an enemy holds attacks whoever is inside", () => {
    const structure = bunker({ garrison: 7, holder: 1 });
    expect(deedsOf({ ...ground, structure }, ALL, false, 0)).toEqual([
      { does: "attack", units: [1, 2, 3], target: 7 },
    ]);
  });

  test("on one where an enemy was seen goes there and fights whoever is met", () => {
    const structure = bunker({ garrison: 7, holder: 1 });
    expect(deedsOf({ ...ground, structure, isRemembered: true }, ALL, false, 0)).toEqual([
      { does: "attack-move", units: [1, 2, 3], at: { x: 21, z: 31 } },
    ]);
  });

  test("on a planned trench lets diggers dig, and the others go there", () => {
    expect(click({ trench }, ALL, true)).toEqual([
      ["dig", 1],
      ["attack-move", 2, 3],
    ]);
    expect(click({ trench }, [engineers])).toEqual([["dig", 1]]);
    expect(click({ trench }, [rifles])).toEqual([["move", 2]]);
  });

  test("on a finished trench that is damaged lets diggers mend it", () => {
    const damaged = { ...trench, finished: true };
    expect(click({ trench: damaged })).toEqual([
      ["mend", 1],
      ["move", 2, 3],
    ]);
    const [deed] = deedsOf({ ...ground, trench: damaged }, [engineers], false, 0);
    expect(deed).toEqual({ does: "mend", units: [1], trench: damaged });
  });
});

describe("while a place to fire at is chosen", () => {
  test("a click is about the ground, whoever stands there", () => {
    const deed = { does: "fire-at", units: [3], at };
    expect(firesAt(ground, [3])).toEqual([deed]);
    expect(firesAt({ ...ground, enemy: 9, trench }, [3])).toEqual([deed]);
    expect(firesAt({ ...ground, at: undefined, enemy: 9 }, [3])).toEqual([]);
    expect(firesAt(ground, [])).toEqual([]);
  });

  test("on a bunker it is about the middle of it, empty or not", () => {
    for (const structure of [bunker(), bunker({ garrison: 7, holder: 1 })]) {
      expect(firesAt({ ...ground, structure }, [3])).toEqual([
        { does: "fire-at", units: [3], at: { x: 21, z: 31 } },
      ]);
    }
  });
});
