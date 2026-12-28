import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import type { StructureKind } from "../sim/module.ts";
import { type BattleEvent, Role, Thrown } from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import { Indoors } from "./indoors.ts";

/** It looks north from (50, 40), with its door in the south. */
const HOUSE: StructureKind = {
  name: "house",
  about: "",
  may_build: true,
  only_in_matches: false,
  build_s: 20,
  width_cm: 800,
  depth_cm: 600,
  height_cm: 210,
  port_height_cm: 120,
  port_arc_deg: 90,
  ports: [
    [0, 375, 0, 1],
    [-475, 0, -1, 0],
  ],
  door: [0, -400, 0, -1],
};
const STANDS = { id: 7, kind: 0, x: 50, z: 40, heading: 0, floor: 3 } as Structure;
const [US, THEM] = [0, 1];
const INSIDE = 1 << 28;

interface Person {
  id?: number;
  owner?: number;
  role?: Role;
  inside?: boolean;
  at: [x: number, z: number];
}
/** Somebody of ours at the slit in the front, or of theirs. */
const holder = (owner: number): Person => ({ owner, inside: true, at: [50, 36.25] });
const raider = (owner: number): Person => ({
  ...{ id: 1, owner, role: Role.Inside, inside: true },
  at: [51, 41],
});

function frame(people: readonly Person[]): Frame {
  const ints = (of: (p: Person) => number) => Int32Array.from(people, of);
  const metres = (of: (p: Person) => number) => Float32Array.from(people, of);
  return {
    count: people.length,
    ids: ints(({ id = 0 }) => id),
    unitIds: ints(({ id = 0 }) => id),
    packed: ints(
      ({ owner = US, role = Role.None, inside = false }) =>
        (owner << 16) | (role << 21) | (inside ? INSIDE : 0),
    ),
    state: ints(() => 0),
    x: metres(({ at }) => at[0]),
    z: metres(({ at }) => at[1]),
    heading: metres(() => 0),
    aim: metres(() => 0),
    learned: new Map(),
  };
}

function watch() {
  let open: readonly number[] = [];
  const finished = [STANDS];
  const roofs = {
    finished,
    openUp: (ids: ReadonlySet<number>) => {
      open = [...ids];
    },
  };
  const indoors = new Indoors(roofs, () => [HOUSE], US);
  const update = (people: readonly Person[], events: readonly BattleEvent[] = [], seconds = 0.1) =>
    indoors.update(frame(people), events, seconds);
  return { indoors, finished, update, open: () => open };
}
const COMMON = { tick: 1, entity: 1, x: 50, z: 44 };
/** A grenade that somebody throws in through the door. */
const INTO = { what: Thrown.Inside, toX: 50, toZ: 41, seconds: 0.9, bursts: 2.2 };

describe("the roof of a structure", () => {
  test("goes away while our people are inside to clear it", () => {
    const { update, open } = watch();
    update([holder(THEM)]);
    expect(open()).toEqual([]);
    update([holder(THEM), raider(US)]);
    expect(open()).toEqual([7]);
  });

  test("goes away while others clear one that we hold, and not while we only hold it", () => {
    const { update, open } = watch();
    update([holder(US)]);
    expect(open()).toEqual([]);
    update([holder(US), raider(THEM)]);
    expect(open()).toEqual([7]);
  });

  test("stays if none of ours are in there", () => {
    const { update, open } = watch();
    update([holder(THEM), { ...raider(2) }]);
    expect(open()).toEqual([]);
  });

  test("goes away while somebody shoots in from the door", () => {
    const { update, open } = watch();
    const shot = { ...COMMON, type: "shot", toX: 50, toZ: 38 } as BattleEvent;
    update([holder(THEM)], [shot]);
    expect(open()).toEqual([7]);
    // A shot at the slits from far away hits the wall.
    const { update: outside, open: still } = watch();
    outside(
      [holder(THEM)],
      [{ ...COMMON, type: "shot", z: 10, toX: 50, toZ: 36.2 } as BattleEvent],
    );
    expect(still()).toEqual([]);
  });

  test("comes back a moment after the last of them is out", () => {
    const { update, open } = watch();
    update([holder(THEM), raider(US)]);
    update([], [], 1);
    expect(open()).toEqual([7]);
    update([], [], 1);
    expect(open()).toEqual([]);
  });

  test("is forgotten with the structure", () => {
    const { indoors, finished, update, open } = watch();
    update([raider(US)]);
    finished.length = 0;
    update([raider(US)]);
    expect(open()).toEqual([]);
    expect(indoors.holes(7)).toEqual([]);
  });
});

describe("somebody inside", () => {
  test("is not drawn under the roof, whoever it is", () => {
    const { indoors, update } = watch();
    const people = [holder(THEM), raider(2)];
    update(people);
    expect(indoors.place(frame(people), 0)).toBe(false);
    expect(indoors.place(frame(people), 1)).toBe(false);
  });

  test("stands on the floor behind the slit once one looks in", () => {
    const { indoors, update } = watch();
    const people = [holder(THEM), raider(US)];
    update(people);
    const at = indoors.place(frame(people), 0);
    expect(at).toMatchObject({ x: 50, y: 3 });
    expect((at || undefined)?.z).toBeCloseTo(37.7);
    expect(indoors.place(frame(people), 1)).toMatchObject({ x: 51, y: 3, z: 41 });
  });

  test("walks on the ground until they are through the door", () => {
    const { indoors, update } = watch();
    const people = [{ ...raider(US), at: [50, 43.8] as [number, number] }];
    update(people);
    expect(indoors.place(frame(people), 0)).toMatchObject({
      y: undefined,
      z: expect.closeTo(43.8),
    });
  });

  test("falls with the flash of a grenade, before the roof is gone", () => {
    const { indoors, update, open } = watch();
    update([holder(THEM)], [{ ...COMMON, type: "burst", structure: 7, weapon: 255 }]);
    expect(open()).toEqual([]);
    expect(indoors.within(50, 36.25)).toMatchObject({ y: 3 });
    for (let i = 0; i < 10; i++) update([]);
    expect(indoors.within(50, 36.25)).toBeUndefined();
  });

  test("falls where they were drawn", () => {
    const { indoors, update } = watch();
    expect(indoors.within(50, 36.25)).toBeUndefined();
    update([holder(THEM), raider(US)]);
    expect(indoors.within(50, 36.25)?.z).toBeCloseTo(37.7);
  });
});

describe("somebody at the door", () => {
  const beside = (x: number, role: Role = Role.Beside): Person => ({
    ...{ id: 3, role },
    at: [x, 43.85],
  });
  /** Until nobody moves any more. */
  const settle = (who: Person, events: readonly BattleEvent[] = []) => {
    const { indoors, update } = watch();
    update([who], events);
    let at = indoors.place(frame([who]), 0);
    for (let i = 0; i < 20; i++) {
      update([who], [], 0.05);
      const next = indoors.place(frame([who]), 0);
      if (!at || !next) throw new Error("they are outside");
      expect(Math.hypot(next.x - at.x, next.z - at.z)).toBeLessThan(0.1);
      at = next;
    }
    if (!at) throw new Error("they are outside");
    return at;
  };

  test("presses against the wall, and knows on which side the door is", () => {
    for (const [x, aside] of [
      [51.8, 1.8],
      [48.2, -1.8],
    ] as const) {
      const at = settle(beside(x));
      expect(at.x).toBeCloseTo(x);
      expect(at.z).toBeCloseTo(43.8);
      // To the right of whoever comes out to the south is the west.
      expect(at.door).toMatchObject({ at: "wall", braces: false });
      expect(at.door?.aside).toBeCloseTo(-aside);
      expect(Math.abs(at.door?.out ?? 0)).toBeCloseTo(Math.PI);
    }
  });

  test("stands next to the post to shoot in, and out of the way of the others", () => {
    const at = settle(beside(50.95, Role.Doorway));
    expect(at.door?.at).toBe("post");
    expect(at.x).toBeCloseTo(50.78);
    expect(at.z).toBeCloseTo(43.72);
  });

  test("who waits further away stays there", () => {
    const at = settle({ ...beside(51.8), at: [51.8, 45.7] });
    expect(at).toMatchObject({ x: expect.closeTo(51.8), z: expect.closeTo(45.7) });
    expect(at.door?.at).toBe("away");
  });

  test("braces right before the grenade goes off, and not before", () => {
    const { indoors, update } = watch();
    const [who, toss] = [beside(51.8), { ...COMMON, type: "throw", ...INTO } as BattleEvent];
    const braces = () => (indoors.place(frame([who]), 0) || undefined)?.door?.braces;
    update([who], [toss]);
    expect(braces()).toBe(false);
    update([who], [], 1.5);
    expect(braces()).toBe(true);
    update([who], [], 1);
    expect(braces()).toBe(false);
  });

  test("whoever throws has room for the arm", () => {
    const toss = { ...COMMON, type: "throw", entity: 3, ...INTO };
    const { indoors, update } = watch();
    const who = beside(49.05);
    update([who], [toss as BattleEvent]);
    for (let i = 0; i < 10; i++) {
      update([who], [], 0.05);
      indoors.place(frame([who]), 0);
    }
    const at = indoors.place(frame([who]), 0);
    expect((at || undefined)?.z).toBeCloseTo(44, 1);
  });
});
