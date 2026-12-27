import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import { spotOn, UnderFire, UnitMarks } from "./marks.ts";

interface Member {
  id?: number;
  unit?: number;
  kind?: number;
  x?: number;
  z?: number;
  owner?: number;
  health?: number;
  /** In percent. */
  fear?: number;
  inside?: boolean;
}

function frameOf(members: Member[]): Frame {
  const count = members.length;
  const words = (of: (member: Member, i: number) => number) => new Int32Array(members.map(of));
  return {
    count,
    ids: words(({ id }, i) => id ?? i),
    unitIds: words(({ unit }, i) => unit ?? i),
    packed: words(
      ({ kind = 0, owner = 0, inside }) => kind | (owner << 16) | (inside ? 16 << 24 : 0),
    ),
    state: words(({ health = 100, fear = 0 }) => health | (fear << 8)),
    x: Float32Array.from(members, ({ x = 0 }) => x),
    z: Float32Array.from(members, ({ z = 0 }) => z),
    heading: new Float32Array(count),
    aim: new Float32Array(count),
    learned: new Map(),
  };
}

describe("a point on the minimap", () => {
  const box = { left: 100, top: 50, width: 200, height: 200 };
  test("is the same share of the map, whatever its size", () => {
    expect(spotOn(box, 150, 200, 256)).toEqual({ x: 64, z: 192 });
    expect(spotOn(box, 150, 200, 96)).toEqual({ x: 24, z: 72 });
  });

  test("beyond its edge is the edge of the map", () => {
    expect(spotOn(box, 20, 900, 256)).toEqual({ x: 0, z: 256 });
  });
});

describe("UnderFire", () => {
  test("knows whoever is being shot at, hit or not", () => {
    const fire = new UnderFire();
    fire.update(frameOf([{ fear: 3 }, {}]), 0);
    expect([fire.has(0), fire.has(1)]).toEqual([true, false]);
    fire.update(frameOf([{}, {}]), 100);
    expect(fire.has(0)).toBe(false);
  });

  test("remembers for a while who was hurt, as nothing frightens a tank", () => {
    const fire = new UnderFire();
    fire.update(frameOf([{ health: 80 }]), 0);
    expect(fire.has(0)).toBe(false);
    fire.update(frameOf([{ health: 60 }]), 100);
    expect(fire.has(0)).toBe(true);
    fire.update(frameOf([{ health: 60 }]), 1_500);
    expect(fire.has(0)).toBe(true);
    fire.update(frameOf([{ health: 60 }]), 5_000);
    expect(fire.has(0)).toBe(false);
  });

  test("goes by who it is and not by the place in the list, however many there were", () => {
    const fire = new UnderFire();
    fire.update(
      frameOf([
        { id: 3, health: 100 },
        { id: 9_000, health: 50 },
      ]),
      0,
    );
    fire.update(frameOf([{ id: 9_000, health: 50 }]), 50);
    expect(fire.has(9_000)).toBe(false);
    fire.update(frameOf([{ id: 9_000, health: 40 }]), 100);
    expect(fire.has(9_000)).toBe(true);
    expect(fire.has(3)).toBe(false);
  });
});

describe("UnitMarks", () => {
  const gather = (members: Member[], fire = new UnderFire()) => {
    const marks = new UnitMarks();
    // Twice, as nothing may be left over from the last time.
    marks.gather(frameOf([{ unit: 900, x: 77 }, ...members]), fire);
    marks.gather(frameOf(members), fire);
    return Array.from({ length: marks.count }, (_, i) => ({
      unit: marks.unit[i],
      kind: marks.kind[i],
      owner: marks.owner[i],
      x: marks.x[i],
      z: marks.z[i],
      struck: marks.struck[i] === 1,
    }));
  };

  test("a unit has one, in the middle of its members", () => {
    const members = [
      { unit: 5, x: 10, z: 20 },
      { unit: 700, kind: 2, owner: 1, x: 50, z: 60 },
      { unit: 5, x: 14, z: 30 },
    ];
    expect(gather(members)).toEqual([
      { unit: 5, kind: 0, owner: 0, x: 12, z: 25, struck: false },
      { unit: 700, kind: 2, owner: 1, x: 50, z: 60, struck: false },
    ]);
  });

  test("whoever is in a bunker is left out", () => {
    const members = [
      { unit: 1, inside: true, x: 90 },
      { unit: 2, inside: true },
      { unit: 1, x: 10 },
    ];
    expect(gather(members)).toMatchObject([{ unit: 1, x: 10 }]);
  });

  test("it is under fire if one of its members is", () => {
    const members = [{ unit: 1 }, { unit: 1, fear: 20 }, { unit: 2 }];
    const fire = new UnderFire();
    fire.update(frameOf(members), 0);
    expect(gather(members, fire).map(({ struck }) => struck)).toEqual([true, false]);
  });
});
