import { describe, expect, test } from "vitest";
import type { Frame } from "../sim/interpolator.ts";
import type { StructureKind, WeaponKind } from "../sim/module.ts";
import {
  addGarrison,
  addGun,
  addPlaces,
  addUnits,
  addUnitsAt,
  forPlaces,
  judge,
  Reaches,
  type Site,
} from "./reaches.ts";

const weapon = (name: string, range: number, more: Partial<WeaponKind> = {}): WeaponKind => ({
  name,
  range_cm: range * 100,
  min_range_cm: 0,
  arc_deg: 360,
  blast_cm: 0,
  at_places: false,
  melee: false,
  spends_itself: false,
  lobs: false,
  setup_ms: 0,
  ...more,
});
const [RIFLE, GUN, MORTAR, BLADES] = [0, 1, 2, 3];
const WEAPONS = [
  weapon("rifle", 50),
  weapon("machine_gun", 65, { arc_deg: 90 }),
  weapon("mortar", 100, { min_range_cm: 2000 }),
  weapon("blades", 2, { melee: true }),
];
/** One port to the front, one to the left and one to the right. */
const HUT: StructureKind = {
  name: "hut",
  about: "",
  may_build: true,
  only_in_matches: false,
  build_s: 20,
  width_cm: 400,
  depth_cm: 400,
  height_cm: 200,
  port_height_cm: 120,
  port_arc_deg: 90,
  ports: [
    [0, 200, 0, 1],
    [-200, 0, -1, 0],
    [200, 0, 1, 0],
  ],
  door: [0, -300, 0, -1],
};
const EAST = Math.PI / 2;

test("a building that shoots by itself reaches as far all round its middle", () => {
  const gun = { weapon: GUN, at_cm: [0, 0, 350] as [number, number, number], harms: [] };
  const [armed, empty] = [new Reaches(), new Reaches()];
  addGun(armed, WEAPONS, { x: 10, z: 20, heading: EAST, kind: { ...HUT, gun } });
  expect(armed.count).toBe(1);
  expect(armed.outside(10, 85)).toBeCloseTo(0);
  expect(armed.outside(-55, 20)).toBeCloseTo(0);
  expect(judge(armed, WEAPONS, 10, 90)).toMatchObject({ metres: 70, reached: false });
  addGun(empty, WEAPONS, { x: 10, z: 20, heading: EAST, kind: HUT });
  expect(empty.count).toBe(0);
});

interface Soldier {
  unit: number;
  weapon: number;
  x: number;
  z: number;
  aim?: number;
  inside?: boolean;
}
function frame(soldiers: Soldier[]): Frame {
  const column = (of: (soldier: Soldier, i: number) => number) => soldiers.map(of);
  return {
    count: soldiers.length,
    ids: Int32Array.from(column((_, i) => 10 + i)),
    unitIds: Int32Array.from(column(({ unit }) => unit)),
    packed: Int32Array.from(column(({ inside }) => (inside ? 16 << 24 : 0))),
    state: Int32Array.from(column(({ weapon }) => 100 | (weapon << 16))),
    x: Float32Array.from(column(({ x }) => x)),
    z: Float32Array.from(column(({ z }) => z)),
    heading: new Float32Array(soldiers.length),
    aim: Float32Array.from(column(({ aim }) => aim ?? 0)),
    learned: new Map(),
  };
}
const all = () => true;
const nowhere = () => undefined;
function reached(soldiers: Soldier[], host: (unit: number) => Site | undefined = nowhere): Reaches {
  const reaches = new Reaches();
  addUnits(reaches, frame(soldiers), all, WEAPONS, host);
  return reaches;
}
const words = (reaches: Reaches, x: number, z: number) => judge(reaches, WEAPONS, x, z)?.words;

describe("reaches", () => {
  test("count from everyone who carries the weapon", () => {
    const reaches = reached([
      { unit: 1, weapon: RIFLE, x: 100, z: 100 },
      { unit: 1, weapon: RIFLE, x: 104, z: 100 },
    ]);
    expect(reaches.count).toBe(2);
    expect(reaches.outside(153, 100)).toBeCloseTo(-1, 4);
    expect(reaches.outside(155, 100)).toBeCloseTo(1, 4);
    expect(reaches.outside(49, 100)).toBeCloseTo(1, 4);
  });

  test("leave out those who are not meant, have nothing or only blades", () => {
    const reaches = new Reaches();
    const soldiers = [
      { unit: 1, weapon: RIFLE, x: 0, z: 0 },
      { unit: 2, weapon: RIFLE, x: 0, z: 0 },
      { unit: 2, weapon: BLADES, x: 0, z: 0 },
      { unit: 2, weapon: 255, x: 0, z: 0 },
    ];
    addUnits(reaches, frame(soldiers), (unit) => unit === 2, WEAPONS, nowhere);
    expect(reaches.count).toBe(1);
  });

  test("a gun reaches only as far round as its arc", () => {
    const reaches = reached([{ unit: 1, weapon: GUN, x: 100, z: 100, aim: EAST }]);
    expect(reaches.outside(160, 100)).toBeCloseTo(-5, 4);
    expect(reaches.outside(100, 60)).toBeGreaterThan(20);
    // Along the edge of the arc it is as far from it on either side.
    expect(reaches.outside(140, 62)).toBeCloseTo(-reaches.outside(138, 60), 1);
    expect(reaches.outside(90, 100)).toBeCloseTo(10, 4);
  });

  test("a mortar cannot reach what is close, but the rifles beside it can", () => {
    const mortar: Soldier = { unit: 1, weapon: MORTAR, x: 100, z: 100 };
    const alone = reached([mortar]);
    expect(alone.outside(110, 100)).toBeCloseTo(10, 4);
    expect(alone.outside(150, 100)).toBeCloseTo(-30, 4);
    expect(reached([mortar, { ...mortar, weapon: RIFLE }]).outside(110, 100)).toBeLessThan(0);
  });

  test("grow as large as they have to", () => {
    const some = Array.from({ length: 900 }, (_, i) => ({ unit: 1, weapon: RIFLE, x: i, z: 0 }));
    const reaches = reached(some);
    expect(reaches.count).toBe(900);
    expect(reaches.outside(949, 0)).toBeCloseTo(0, 4);
    reaches.clear();
    expect(reaches.outside(949, 0)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("in a structure", () => {
  const site: Site = { x: 100, z: 100, heading: 0, kind: HUT };

  test("everybody reaches what is in front of their port", () => {
    const reaches = new Reaches();
    const members = [RIFLE, RIFLE, RIFLE].map((weapon, port) => ({ weapon, port }));
    addGarrison(reaches, WEAPONS, site, members);
    expect(reaches.count).toBe(3);
    expect(reaches.outside(100, 49)).toBeCloseTo(-1, 4);
    expect(reaches.outside(51, 100)).toBeLessThan(0);
    expect(reaches.outside(100, 120)).toBeGreaterThan(5);
  });

  test("they turn with it", () => {
    const reaches = new Reaches();
    addGarrison(reaches, WEAPONS, { ...site, heading: EAST }, [{ weapon: RIFLE, port: 0 }]);
    expect(reaches.outside(151, 100)).toBeCloseTo(-1, 4);
    expect(reaches.outside(49, 100)).toBeGreaterThan(5);
  });

  test("a weapon can also be fired from the ports that are free", () => {
    const reaches = new Reaches();
    addGarrison(reaches, WEAPONS, site, [
      { weapon: GUN, port: 0 },
      { weapon: RIFLE, port: 1 },
    ]);
    // To the right goes whoever has somebody to shoot at there.
    expect(judge(reaches, WEAPONS, 160, 100)?.words).toBe("only machine gun");
    expect(judge(reaches, WEAPONS, 140, 100)?.words).toBe("in range");
    // The rifle cannot take the place of the gun.
    expect(judge(reaches, WEAPONS, 100, 60)?.words).toBe("only machine gun");
  });

  test("those who are inside are found at the port where they stand", () => {
    const soldiers = [
      { unit: 4, weapon: RIFLE, x: 102, z: 100, inside: true },
      { unit: 4, weapon: RIFLE, x: 100, z: 98, inside: true },
      { unit: 4, weapon: GUN, x: 98, z: 100, inside: true },
    ];
    const reaches = reached(soldiers, (unit) => (unit === 4 ? site : undefined));
    expect(reaches.count).toBe(3);
    expect(words(reaches, 37, 100)).toBe("only machine gun");
    // The gun would reach this far, but not out of a port that is taken.
    expect(words(reaches, 160, 100)).toBe("outside the arc");
    expect(words(reaches, 180, 100)).toBe("out of range");
  });
});

test("after an order they reach as far from the places that they would get", () => {
  const soldiers = [
    { unit: 1, weapon: RIFLE, x: 100, z: 100 },
    { unit: 1, weapon: GUN, x: 102, z: 100 },
    { unit: 2, weapon: RIFLE, x: 0, z: 0 },
  ];
  const places = [
    { who: 11, x: 200, z: 100, gun: EAST },
    { who: 10, x: 204, z: 100 },
    { who: 99, x: 300, z: 100 },
  ];
  const there = new Reaches();
  addPlaces(there, frame(soldiers), WEAPONS, places, { by: { x: 0, z: 10 }, turn: 0 });
  expect(there.count).toBe(2);
  // The simulation says which way the gun is set up.
  expect(words(there, 264, 110)).toBe("only machine gun");
  expect(words(there, 156, 110)).toBe("only rifle");
  there.clear();
  // The mouse has turned to the north since it was asked.
  addPlaces(there, frame(soldiers), WEAPONS, places, { by: { x: 0, z: 0 }, turn: -EAST });
  expect(words(there, 200, 40)).toBe("only machine gun");
});

describe("what is said about a point", () => {
  test("is how far it is, and whether they can shoot that far", () => {
    const reaches = reached([
      { unit: 1, weapon: RIFLE, x: 100, z: 100 },
      { unit: 1, weapon: RIFLE, x: 110, z: 100 },
    ]);
    expect(judge(reaches, WEAPONS, 142.4, 100)).toEqual({
      metres: 32,
      words: "in range",
      reached: true,
    });
    expect(judge(reaches, WEAPONS, 165, 100)).toEqual({
      metres: 55,
      words: "out of range",
      reached: false,
    });
    expect(judge(new Reaches(), WEAPONS, 0, 0)).toBeUndefined();
  });

  test("names those who can, if others cannot", () => {
    const at = { unit: 1, x: 100, z: 100, aim: EAST };
    const rifles = [
      { ...at, weapon: RIFLE },
      { ...at, weapon: RIFLE },
    ];
    const reaches = reached([...rifles, { ...at, weapon: GUN }, { ...at, weapon: MORTAR }]);
    expect(words(reaches, 110, 100)).toBe("only rifles and machine gun");
    expect(words(reaches, 130, 100)).toBe("in range");
    expect(words(reaches, 190, 100)).toBe("only mortar");
  });

  test("says why nobody can", () => {
    const at = { unit: 1, x: 100, z: 100, aim: EAST };
    expect(words(reached([{ ...at, weapon: MORTAR }]), 110, 100)).toBe("too close");
    expect(words(reached([{ ...at, weapon: GUN }]), 60, 100)).toBe("outside the arc");
    expect(words(reached([{ ...at, weapon: GUN }]), 10, 100)).toBe("out of range");
  });

  test("agrees with the outline to the centimetre", () => {
    const reaches = reached([
      { unit: 1, weapon: GUN, x: 100, z: 100, aim: 0.4 },
      { unit: 1, weapon: MORTAR, x: 104, z: 97 },
    ]);
    for (let i = 0; i < 4_000; i++) {
      const [x, z] = [(i * 7.31) % 220, (i * 3.77) % 220];
      const off = reaches.outside(x, z);
      if (Math.abs(off) < 0.01) continue;
      expect(judge(reaches, WEAPONS, x, z)?.reached, `${x} ${z}`).toBe(off < 0);
    }
  });
});

describe("for firing at a place", () => {
  const guns = forPlaces([
    weapon("rifle", 50),
    weapon("machine_gun", 65, { arc_deg: 90 }),
    weapon("mortar", 100, { min_range_cm: 2000, arc_deg: 90, at_places: true }),
  ]);
  const team = [
    { unit: 1, weapon: RIFLE, x: 100, z: 100 },
    { unit: 1, weapon: MORTAR, x: 100, z: 100, aim: EAST },
  ];

  test("only weapons count that can do it, and those are turned to where it is", () => {
    const reaches = new Reaches();
    addUnits(reaches, frame(team), all, guns, nowhere);
    expect(reaches.count).toBe(1);
    expect(reaches.outside(110, 100)).toBeCloseTo(10, 4);
    expect(reaches.outside(50, 100), "behind it").toBeCloseTo(-30, 4);
  });

  test("they reach as far from where they are sent first", () => {
    const reaches = new Reaches();
    addUnitsAt(reaches, frame(team), guns, new Map([[1, { x: 200, z: 100 }]]));
    expect(reaches.count).toBe(1);
    expect(reaches.outside(290, 100)).toBeCloseTo(-10, 4);
    expect(reaches.outside(60, 100)).toBeCloseTo(40, 4);
  });
});
