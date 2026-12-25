import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import { Fill, sortUnits, spotOn, UnderFire } from "./marks.ts";

interface Member {
  id?: number;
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
    unitIds: words((_, i) => i),
    packed: words(({ owner = 0, inside }) => (owner << 16) | (inside ? 16 << 24 : 0)),
    state: words(({ health = 100, fear = 0 }) => health | (fear << 8)),
    x: new Float32Array(count),
    z: new Float32Array(count),
    heading: new Float32Array(count),
    aim: new Float32Array(count),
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

describe("sortUnits", () => {
  const nobody = new UnderFire();

  test("tells own units from enemies and leaves out who is in a bunker", () => {
    const frame = frameOf([{ owner: 1 }, { owner: 0 }, { inside: true }, { owner: 1 }]);
    const fills = new Uint8Array(4);
    sortUnits(frame, 0, nobody, false, fills);
    expect([...fills]).toEqual([Fill.Enemy, Fill.Own, Fill.None, Fill.Enemy]);
  });

  test("own units under fire blink, and enemies do not", () => {
    const frame = frameOf([{ fear: 20 }, { owner: 1, fear: 20 }, {}]);
    const fire = new UnderFire();
    fire.update(frame, 0);
    const fills = new Uint8Array(3);
    sortUnits(frame, 0, fire, true, fills);
    expect([...fills]).toEqual([Fill.Struck, Fill.Enemy, Fill.Own]);
    sortUnits(frame, 0, fire, false, fills);
    expect([...fills]).toEqual([Fill.Own, Fill.Enemy, Fill.Own]);
  });
});
