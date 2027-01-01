/**
 * What the rivet tower of the mining guild consists of: four legs with braces
 * between them, and on top of that a house with two barrels that turns to
 * whatever it shoots at, with a drum full of rivets hanging from it.
 */

import { lamp, type Member, outwards, plate, SLAB_TOP, slab } from "./guild-kit.ts";
import {
  block,
  CART,
  CONCRETE,
  FLOOR,
  IRON,
  LAMP,
  OCHRE,
  type Point,
  panel,
  quad,
  RUST,
  rod,
  STEEL,
} from "./guild-shapes.ts";
import type { Corner } from "./mesh-cut.ts";

/** The legs: how far out they stand below and above, and how high the deck on them is. */
const [FOOT, HEAD, DECK_Y] = [1.85, 0.95, 4.55];
/** Where the upper braces begin. */
const WAIST_Y = 2.5;
const FLOOR_Y = 5.55;
const HOUSE = { wide: 2.4, high: 1.95, deep: 2.3, cut: 0.32 };
const BARREL_Y = FLOOR_Y + 0.95;
/** The drum: its middle, and half its width. */
const DRUM = { x: 0.3, y: 5.12, front: -2.05, back: -1.2, radius: 0.6 };
/** What is on this turns with the house, and falls where that faces. */
const TURNS = "ring";
/** The neck is pushed up through the deck, with the house on it. */
const [NECK_STARTS, RISES]: [number, Point] = [0.5, [0, DECK_Y - FLOOR_Y, 0]];

const outAt = (y: number): number => FOOT + ((HEAD - FOOT) * (y - SLAB_TOP)) / (DECK_Y - SLAB_TOP);
/** A point on one of the four sides of the legs: so high, and so far along that. */
function on(side: number, y: number, along: number, out = outAt(y)): Point {
  const [x, z] = [
    [out, along],
    [-along, out],
    [-out, -along],
    [along, -out],
  ][side] as [number, number];
  return [x, y, z];
}

function legs(): Corner[] {
  return [
    ...[-1, 1].flatMap((x) =>
      [-1, 1].flatMap((z) => [
        ...rod([FOOT * x, SLAB_TOP, FOOT * z], [HEAD * x, DECK_Y, HEAD * z], [0.34, 0.34], OCHRE),
        ...block([0.78, 0.2, 0.78], [FOOT * x, SLAB_TOP, FOOT * z], CONCRETE, { narrows: 0.08 }),
        ...block([0.5, 0.34, 0.5], [1.83 * x, SLAB_TOP, 1.83 * z], RUST, { narrows: 0.06 }),
      ]),
    ),
    ...block([2.35, 0.22, 2.35], [0, DECK_Y - 0.02, 0], OCHRE, { shade: 0.9 }),
    ...[0, 1, 2, 3].flatMap((side) => {
      const at = (y: number, end: number) => on(side, y, end * outAt(y));
      return rod(at(WAIST_Y, -1), at(WAIST_Y, 1), [0.14, 0.2], OCHRE, { shade: 0.8 });
    }),
  ];
}

/** Two crossed beams on one side, below or above the waist. They break off first. */
function braces(side: number, upper: boolean, starts: number): Member {
  const [low, high] = upper ? [WAIST_Y, DECK_Y - 0.1] : [SLAB_TOP + 0.35, WAIST_Y];
  const at = (y: number, end: number) => on(side, y, end * (outAt(y) - 0.1));
  const beam = (end: number) =>
    rod(at(low, -end), at(high, end), [0.1, 0.15], OCHRE, { shade: upper ? 0.95 : 0.85 });
  const [x, , z] = on(side, low, 0, 0.5 + 0.2 * (side % 2));
  return {
    ...{ name: `braces ${side} ${upper ? 1 : 0}`, starts },
    plain: [...beam(-1), ...beam(1)],
    arrives: { about: on(side, low, 0), turn: outwards(side, 78) },
    falls: {
      about: on(side, low, 0),
      turn: outwards(side, 93 + 5 * (side % 3)),
      drop: [x, SLAB_TOP + 0.12 - low, z],
      ...{ seconds: 0.9, slow: 2.4 },
    },
  };
}

function ladder(): Member {
  const at = (x: number, y: number): Point => [x, y, outAt(y) + 0.34];
  const [low, high, half] = [SLAB_TOP, DECK_Y + 0.95, 0.24];
  const rungs = 15;
  return {
    ...{ name: "ladder", starts: 0.57 },
    plain: [
      ...[-half, half].flatMap((x) =>
        rod(at(x, low), at(x, high), [0.07, 0.07], IRON, { sides: 3 }),
      ),
      ...Array.from({ length: rungs }, (_, i) => {
        const y = low + ((high - low) * (i + 0.7)) / rungs;
        return rod(at(-half, y), at(half, y), [0.05, 0.05], IRON, { sides: 3 });
      }).flat(),
    ],
    arrives: { about: at(0, low), grows: [1, 0.05, 1] },
    falls: { about: at(0, low), turn: [0, 24, 84], drop: [-0.6, 0.3, 0.5], seconds: 1.2 },
  };
}

/** The walls of the house with their edges cut off, and a roof that is a little smaller. */
function house(): Corner[] {
  const { wide, high, deep, cut } = HOUSE;
  const ring = (y: number, less: number): Point[] => {
    const [w, d] = [wide / 2 - less, deep / 2 - less];
    return [
      [-w + cut, y, d],
      [w - cut, y, d],
      [w, y, d - cut],
      [w, y, -d + cut],
      [w - cut, y, -d],
      [-w + cut, y, -d],
      [-w, y, -d + cut],
      [-w, y, d - cut],
    ];
  };
  const rings = [
    ring(FLOOR_Y, 0.16),
    ring(FLOOR_Y + 0.2, 0),
    ring(FLOOR_Y + high - 0.28, 0),
    ring(FLOOR_Y + high, 0.26),
  ];
  const walls = rings.slice(1).flatMap((top, k) =>
    top.flatMap((_, i) => {
      const next = (i + 1) % top.length;
      const low = rings[k] ?? top;
      // Its front is steel, and so are the edges beside that.
      const isFront = i >= 3 && i <= 5;
      const four = [low[i], low[next], top[next], top[i]] as Point[];
      return quad(four, isFront ? STEEL : OCHRE, isFront ? 0.72 : k === 2 ? 1.12 : 1);
    }),
  );
  const z = -deep / 2 - 0.01;
  const [low, top] = [FLOOR_Y + 1.38, FLOOR_Y + 1.52];
  const slit: Point[] = [
    [0.6, low, z],
    [-0.6, low, z],
    [-0.6, top, z],
    [0.6, top, z],
  ];
  const back = deep / 2 + 0.01;
  const door: Point[] = [
    [-0.38, FLOOR_Y + 0.21, back],
    [0.38, FLOOR_Y + 0.21, back],
    [0.38, FLOOR_Y + 1.6, back],
    [-0.38, FLOOR_Y + 1.6, back],
  ];
  return [
    ...walls,
    ...panel(rings[3] ?? [], OCHRE, [3, 3], { above: 0.3, shade: 1.1 }),
    ...quad(slit, IRON, 0.14),
    // The door to the balcony.
    ...quad(door, RUST, 1.1),
  ];
}

/** An armoured plate on one side of the house, with warning stripes along its lower edge. */
function armour(side: 1 | -1, starts: number): Member {
  const x = side * (HOUSE.wide / 2 + 0.05);
  const [low, long, high] = [FLOOR_Y + 0.28, 1.42, 1.28];
  const face = x + side * 0.056;
  const at = (along: number, up: number): Point => [face, low + up, -side * along];
  const half = long / 2;
  const plate = [at(-half, 0), at(half, 0), at(half, high), at(-half, high)];
  return {
    ...{ name: `armour ${side}`, on: TURNS, starts },
    plain: [
      ...block([0.1, high, long], [x, low, 0], OCHRE, { shade: 0.8 }),
      ...panel(plate, CART, [1.9, 1.9], { above: 0.2, shade: 1.1 }),
    ],
    arrives: { about: [x, low, 0], turn: [0, 0, -82 * side] },
    falls: {
      ...{ about: [x, low, 0], turn: [0, 0, -94 * side], seconds: 1 },
      ...{ drop: [side * 1.3, SLAB_TOP - 0.05 - low, 0.4], slow: 2.2 },
    },
  };
}

function barrel(side: 1 | -1, starts: number): Member {
  const x = 0.42 * side;
  const from = -HOUSE.deep / 2;
  const tube = (a: number, b: number, thick: number, surface = IRON, shade = 1) =>
    rod([x, BARREL_Y, a], [x, BARREL_Y, b], [thick, thick], surface, { sides: 7, shade });
  return {
    ...{ name: `barrel ${side}`, on: "house", starts },
    plain: [
      ...tube(from, from - 0.3, 0.46, STEEL, 0.55),
      ...tube(from - 0.2, from - 0.85, 0.3, IRON, 0.9),
      ...tube(from - 0.7, -2.95, 0.19, IRON, 0.75),
      ...tube(-2.78, -3, 0.27, STEEL, 0.6),
    ],
    arrives: { about: [x, BARREL_Y, from], grows: [1, 1, 0.05] },
    // It only hangs down.
    falls: {
      ...{ about: [x, BARREL_Y, from], turn: [-24 - 5 * side, 5 * side, 0], drop: [0, 0, 0] },
      seconds: 0.7,
    },
  };
}

/** Full of rivets, which one sees from in front. */
function drum(): Member {
  const { x, y, front, back, radius } = DRUM;
  const round = (out: number, z: number): Point[] =>
    Array.from({ length: 12 }, (_, i): Point => {
      const angle = (-2 * Math.PI * (i + 0.5)) / 12;
      return [x + out * Math.cos(angle), y + out * Math.sin(angle), z];
    });
  const shell = (a: number, b: number, out: number, shade: number) =>
    rod([x, y, a], [x, y, b], [2 * out, 2 * out], STEEL, { sides: 12, shade });
  const heads = Array.from({ length: 24 }, (_, i) => {
    // Sunflowers place their seeds like that.
    const [out, angle] = [(radius - 0.14) * Math.sqrt((i + 0.4) / 24), 2.4 * i];
    const at: Point = [x + out * Math.cos(angle), y + out * Math.sin(angle), front + 0.1];
    const tip: Point = [at[0], at[1], front - 0.02 - 0.03 * (i % 3)];
    const rim = Array.from({ length: 5 }, (_, k): Point => {
      const turn = (-2 * Math.PI * (k + 0.5)) / 5;
      return [tip[0] + 0.1 * Math.cos(turn), tip[1] + 0.1 * Math.sin(turn), tip[2]];
    });
    const shade = 0.75 + 0.14 * (i % 4);
    return [
      ...rod(at, tip, [0.16, 0.16], IRON, { sides: 5, shade: 0.5 }),
      ...panel(rim, STEEL, [1, 1], { shade }),
    ];
  }).flat();
  return {
    ...{ name: "drum", on: TURNS, starts: 0.84 },
    plain: [
      ...shell(front, back, radius, 0.8),
      ...shell(front - 0.03, front + 0.12, radius + 0.05, 1.1),
      ...shell(back - 0.14, back, radius + 0.05, 0.9),
      ...panel(round(radius, front + 0.1), IRON, [2, 2], { shade: 0.25 }),
      ...heads,
      // It hangs from the floor of the house.
      ...block([0.5, 0.3, 0.5], [x, y + radius - 0.06, back - 0.25], IRON, { shade: 0.8 }),
      ...block([0.9, 0.16, 1.1], [x, FLOOR_Y - 0.12, back + 0.3], IRON, { shade: 0.7 }),
    ],
    arrives: { about: [x, y + radius, back], turn: [-70, 0, 0], grows: [0.5, 0.5, 0.5] },
    falls: {
      ...{ about: [x, y, back], turn: [0, 0, 100], seconds: 1, slow: 2.3 },
      drop: [1.7, SLAB_TOP + radius + 0.02 - y, 0],
    },
  };
}

/** A chain from the drum, in a bow that hangs down beside it. */
function chain(): Member {
  const { x, y, front, radius } = DRUM;
  const links = 13;
  const at = (i: number): Point => {
    const t = i / links;
    return [x - 0.5 + 1 * t, y - 0.2 - 1.35 * Math.sin(Math.PI * t) ** 0.8, front + 0.02];
  };
  return {
    ...{ name: "chain", on: "drum", starts: 0.9 },
    plain: Array.from({ length: links }, (_, i) =>
      rod(at(i), at(i + 1), i % 2 ? [0.13, 0.05] : [0.05, 0.13], IRON, { shade: 1.1 }),
    ).flat(),
    arrives: { about: [x, y - radius, front], grows: [1, 0.05, 1] },
    falls: { about: [x, y - 0.2, front], turn: [0, 0, 0], drop: [0, 0, 0], flat: [1, 0.2, 1] },
  };
}

/** Behind the house, with a railing and a floodlight. */
function balcony(): Member {
  const [half, near, far] = [0.72, HOUSE.deep / 2 - 0.1, HOUSE.deep / 2 + 0.72];
  const rail = (from: Point, to: Point) => rod(from, to, [0.06, 0.06], OCHRE, { sides: 3 });
  const corners: readonly (readonly [number, number])[] = [
    [-half, near],
    [-half, far],
    [half, far],
    [half, near],
  ];
  const spans = corners.slice(1).map((to, i) => [corners[i] ?? to, to] as const);
  const [x, z] = [-half, far];
  const light = FLOOR_Y + 1.75;
  return {
    ...{ name: "balcony", on: TURNS, starts: 0.76 },
    plain: [
      ...block([2 * half + 0.1, 0.1, far - near + 0.1], [0, FLOOR_Y, (near + far) / 2], RUST),
      ...spans.flatMap(([[ax, az], [bx, bz]]) =>
        [0.5, 0.95].flatMap((up) => rail([ax, FLOOR_Y + up, az], [bx, FLOOR_Y + up, bz])),
      ),
      ...corners.flatMap(([x, z]) => rail([x, FLOOR_Y, z], [x, FLOOR_Y + 0.98, z])),
      ...rod([x, FLOOR_Y, z], [x, light, z], [0.09, 0.09], IRON, { sides: 4 }),
      ...block([0.5, 0.38, 0.22], [x, light, z], IRON),
      ...block([0.4, 0.28, 0.06], [x, light + 0.05, z - 0.13], LAMP, { shade: 1.6 }),
    ],
    arrives: { about: [0, FLOOR_Y, near], turn: [-84, 0, 0] },
    falls: {
      ...{ about: [0, FLOOR_Y, near], turn: [72, 8, 0], seconds: 1.1, slow: 2.4 },
      drop: [0.3, SLAB_TOP + 1.1 - FLOOR_Y, 1.3],
    },
  };
}

export function rivetTower(): Member[] {
  const roof = FLOOR_Y + HOUSE.high;
  return [
    slab(5, 5),
    {
      ...{ name: "legs", plain: legs(), starts: 0.07 },
      arrives: { about: [0, SLAB_TOP, 0], grows: [1, 0.05, 1] },
      falls: {
        ...{ about: [0, SLAB_TOP, 0], turn: [0, 17, -8], drop: [0.2, 0, 0] },
        ...{ flat: [1.18, 0.24, 1.18], holds: 1.35, seconds: 1.3, slow: 2.6 },
      },
    },
    ...[2, 0, 1, 3].map((side, i) => braces(side, false, 0.18 + 0.05 * i)),
    ...[2, 0, 1, 3].map((side, i) => braces(side, true, 0.36 + 0.04 * i)),
    ladder(),
    {
      ...{ name: "neck", starts: NECK_STARTS },
      plain: [
        ...block([1.15, FLOOR_Y - DECK_Y, 1.15], [0, DECK_Y, 0], OCHRE, { shade: 0.85 }),
        ...[-1, 1].flatMap((x) =>
          [-1, 1].flatMap((z) =>
            rod(
              [0.85 * x, DECK_Y + 0.15, 0.85 * z],
              [0.5 * x, FLOOR_Y, 0.5 * z],
              [0.14, 0.14],
              RUST,
            ),
          ),
        ),
        ...block([1.5, 0.12, 1.5], [0, FLOOR_Y - 0.1, 0], FLOOR, { shade: 0.6 }),
      ],
      arrives: { about: [0, DECK_Y, 0], from: RISES },
      falls: {
        ...{ about: [0, DECK_Y, 0], turn: [9, 0, -14], drop: [0.3, 1.2 - DECK_Y, -0.2] },
        ...{ flat: [1, 0.3, 1], holds: 1.35, seconds: 1.3, slow: 2.6 },
      },
    },
    // One does not see it. It comes up with the neck, and turns on it.
    {
      ...{ name: TURNS, starts: NECK_STARTS },
      arrives: { about: [0, FLOOR_Y, 0], from: RISES },
      runs: { by: "facing", spins: [0, -1, 0], about: [0, 0, 0] },
    },
    {
      ...{ name: "house", on: TURNS, plain: house(), starts: 0.58 },
      arrives: { about: [0, FLOOR_Y, 0], grows: [1, 0.05, 1] },
      // It comes down on top of its legs, and tips over there.
      falls: {
        ...{ about: [0, FLOOR_Y, 0], turn: [-31, 0, 12], drop: [0.3, 1.35 - FLOOR_Y, -1.2] },
        ...{ holds: 1.35, seconds: 1.3, slow: 2.6 },
      },
    },
    armour(-1, 0.7),
    armour(1, 0.73),
    balcony(),
    barrel(-1, 0.79),
    barrel(1, 0.81),
    drum(),
    {
      ...{ name: "roof", on: "house", starts: 0.87 },
      painted: [plate([1.5, 0.08, 1.45], [0, roof - 0.01, 0], OCHRE)],
      arrives: { about: [0, roof, HOUSE.deep / 2], turn: [70, 0, 0] },
      falls: {
        ...{ about: [0.75, roof, 0], turn: [14, 0, -84], drop: [1.3, SLAB_TOP + 0.9 - roof, 0.3] },
        ...{ seconds: 1.2, slow: 2.2 },
      },
    },
    chain(),
    lamp("lamp", 2.15, 2.15, 2.3, 0.93),
  ];
}
