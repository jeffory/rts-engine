/**
 * What the buildings of the mining guild consist of, in the order in which it
 * is brought. All of it in metres around the middle of the building, with the
 * front towards -z.
 */

import * as THREE from "three";
import type { Turn } from "./building-life.ts";
import type { Ends } from "./building-mesh.ts";
import {
  block,
  CONCRETE,
  disc,
  FLOOR,
  floor,
  IRON,
  LAMP,
  OCHRE,
  type Point,
  RUST,
  rod,
  STEEL,
  wheel,
  YELLOW,
} from "./guild-shapes.ts";
import { type Axis, type Corner, cornersOf, cutAt } from "./mesh-cut.ts";
import type { Shapes } from "./moving-model.ts";

export type GuildKind = "headquarters" | "shift_house" | "conversion_yard";

/** An axis that is as long as the angle in degrees. */
export type Turned = Point;

/** How it is before it is in its place. */
interface Arrival {
  about: Point;
  turn?: Turned;
  from?: Point;
  grows?: Point;
}

/** How it lies in the end. */
export interface Fall extends Omit<Turn, "starts" | "falls"> {
  about: Point;
  turn: Turned;
  drop: Point;
  flat?: Point;
  /** It takes so many seconds. */
  seconds?: number;
  /** The more, the slower it begins to tip over, and to drop. */
  slow?: number;
  late?: number;
}

/** How it moves while it stands. */
export interface Run {
  /** Seconds of work, seconds in which it was not broken, or how far the cage is down. */
  by: "worked" | "turned" | "lift";
  /** Around a point, for each of those. */
  spins?: Turned;
  about?: Point;
  /** There and back. */
  goes?: Point;
  pace?: number;
}

/** Paint in the colour of its owner, and where that ends. */
export interface Painted {
  corners: Corner[];
  ends: Ends;
}

export interface Member {
  name: string;
  /** What carries it. */
  on?: string;
  starts: number;
  /** Its surface, and what of it has the colour of its owner. */
  plain?: Corner[];
  painted?: Painted[];
  /** What stays when the rest of it breaks off, and how that leans in the end. */
  stump?: Corner[];
  leans?: Turned;
  arrives: Arrival;
  falls?: Fall;
  runs?: Run;
}

/** Another size and another place. */
function placed(corners: readonly Corner[], size: Point, by: Point): Corner[] {
  const scale = new THREE.Vector3(...size);
  const move = new THREE.Vector3(...by);
  return corners.map(({ at, normal, uv, shade }) => {
    const [there, facing] = [at.clone(), normal.clone()];
    return {
      at: there.multiply(scale).add(move),
      normal: facing.divide(scale).normalize(),
      uv,
      shade,
    };
  });
}

function shapeFrom(shapes: Shapes, name: string): Corner[] {
  const shape = shapes(name);
  if (!shape) throw new Error(`there is no ${name}`);
  return cornersOf(shape);
}

/** In as many pieces as there are places to cut, and one more. */
function slices(corners: Corner[], axis: Axis, places: readonly number[]): Corner[][] {
  const pieces: Corner[][] = [];
  let rest = corners;
  for (const place of places) {
    const { below, above } = cutAt(rest, axis, place);
    pieces.push(below);
    rest = above;
  }
  return [...pieces, rest];
}

const middle = (three: readonly Corner[], axis: Axis) =>
  three.reduce((sum, { at }) => sum + at[axis], 0) / three.length;

interface Shell {
  /** Where its walls are. */
  halfWide: number;
  front: number;
  back: number;
  floor: number;
  /** Above this it is roof. */
  eaves: number;
  /** Where its walls break off. */
  breaks: number;
  /** Where one bay ends and the next one begins. */
  across: readonly number[];
  along: readonly number[];
}

/** Takes a house to pieces: walls that are tipped up one by one, and plates that lie on them. */
function takeApart(
  house: Corner[],
  { halfWide, front, back, floor, eaves, breaks, across, along }: Shell,
  roofAcross: readonly number[],
  roofAlong: readonly number[],
  [from, wallsUntil, until]: readonly [number, number, number],
): Member[] {
  const { below, above } = cutAt(house, "y", eaves);
  const sides: Record<"front" | "back" | "left" | "right", Corner[]> = {
    ...{ front: [], back: [], left: [], right: [] },
  };
  for (let t = 0; t < below.length; t += 3) {
    const three = below.slice(t, t + 3);
    const [x, z] = [middle(three, "x"), middle(three, "z")];
    const side = halfWide - Math.abs(x);
    const end = Math.min(z - front, back - z);
    const at = end < side ? (z < (front + back) / 2 ? "front" : "back") : x < 0 ? "left" : "right";
    sides[at].push(...three);
  }
  const walls = Object.entries(sides).flatMap(([name, wall]) => {
    const level = name === "front" || name === "back";
    const bays = slices(wall, level ? "x" : "z", level ? across : along);
    const outwards = name === "front" || name === "left" ? -1 : 1;
    const ends = level ? [-halfWide, ...across, halfWide] : [front, ...along, back];
    return bays
      .map((bay, i) => {
        const centre = ((ends[i] ?? 0) + (ends[i + 1] ?? 0)) / 2;
        const depth = level ? (name === "front" ? front : back) : outwards * halfWide;
        return { name: `${name} ${i}`, bay, centre, depth, level, outwards, i };
      })
      .filter(({ bay }) => bay.length > 0);
  });
  // From the back to the front, so that one can still drive in.
  const order = ["back", "left", "right", "front"];
  walls.sort(
    (a, b) => order.indexOf(a.name.split(" ")[0] ?? "") - order.indexOf(b.name.split(" ")[0] ?? ""),
  );
  const members = walls.map(({ name, bay, centre, depth, level, outwards, i }, n): Member => {
    const { below: stump, above: panel } = cutAt(bay, "y", breaks, 0.45);
    const at = (y: number, out = 0): Point =>
      level ? [centre, y, depth + outwards * out] : [depth + outwards * out, y, centre];
    // Positive when it tips over to the outside.
    const tip = (degrees: number): Turned =>
      level ? [outwards * degrees, 0, 0] : [0, 0, -outwards * degrees];
    const inwards = 0.5 + 0.35 * ((n * 7) % 4);
    return {
      ...{ name, plain: panel, stump, leans: tip(i % 2 ? 9 : -7) },
      starts: from + ((wallsUntil - from) * n) / walls.length,
      arrives: { about: at(floor), turn: tip(84) },
      falls: {
        about: at(breaks),
        turn: tip(-96 - 9 * ((n * 5) % 3)),
        drop: level
          ? [0.3 * ((n % 3) - 1), floor + 0.25 + 0.2 * (n % 3) - breaks, -outwards * inwards]
          : [-outwards * inwards, floor + 0.25 + 0.2 * (n % 3) - breaks, 0.3 * ((n % 3) - 1)],
        seconds: 1.2,
        slow: 2.2,
      },
    };
  });
  const rows = slices(above, "z", roofAlong);
  const [xs, zs] = [
    [-halfWide, ...roofAcross, halfWide],
    [front, ...roofAlong, back],
  ];
  const plates = rows.flatMap((row, k) =>
    slices(row, "x", roofAcross).map((plate, i) => ({ plate, i, k })),
  );
  return [
    ...members,
    ...plates
      .filter(({ plate }) => plate.length > 0)
      .map(({ plate, i, k }, n): Member => {
        const at: Point = [
          ((xs[i] ?? 0) + (xs[i + 1] ?? 0)) / 2,
          eaves,
          ((zs[k] ?? 0) + (zs[k + 1] ?? 0)) / 2,
        ];
        const sideways = at[0] === 0 ? 1 : Math.sign(at[0]);
        // It hangs on the frame or on a wall, and swings over from there.
        const hinge: Arrival =
          rows.length > 1
            ? { about: [at[0], eaves, roofAlong[0] ?? 0], turn: [k ? -80 : 80, 0, 0] }
            : { about: [sideways * halfWide, eaves, at[2]], turn: [0, 0, -80 * sideways] };
        return {
          ...{ name: `roof ${i} ${k}`, plain: plate },
          starts: wallsUntil + ((until - wallsUntil) * n) / plates.length,
          arrives: hinge,
          falls: {
            about: at,
            turn: [
              (k % 2 ? 1 : -1) * (9 + 5 * (n % 3)),
              11 * ((n % 3) - 1),
              sideways * (12 + 6 * (n % 2)),
            ],
            drop: [-0.35 * sideways, floor + 1.05 + 0.22 * (n % 3) - eaves, 0],
            seconds: 0.9,
          },
        };
      }),
  ];
}

/** A painted plate. Where the paint has come off it is like the roof below it. */
const plate = (size: Point, at: Point, surface = OCHRE): Painted => ({
  corners: block(size, at, surface),
  ends: [at[0], at[2], size[0] / 2, size[2] / 2],
});

/** Bolts such plates on top of these. */
function paint(members: Member[], plates: Readonly<Record<string, Painted[]>>): void {
  for (const [name, painted] of Object.entries(plates)) {
    const member = members.find((one) => one.name === name);
    if (!member) throw new Error(`there is no ${name}`);
    member.painted = [...(member.painted ?? []), ...painted];
  }
}

/** Paints what faces up between these places, however it slopes. */
function band(
  corners: readonly Corner[],
  [left, right]: readonly [number, number],
  [front, back]: readonly [number, number],
  above: number,
): { painted: Painted[]; plain: Corner[] } {
  const [plain, roof]: [Corner[], Corner[]] = [[], []];
  for (let t = 0; t < corners.length; t += 3) {
    const three = corners.slice(t, t + 3);
    const isRoof = three.every(({ at, normal }) => at.y > above && normal.y > 0.6);
    (isRoof ? roof : plain).push(...three);
  }
  let painted = roof;
  for (const [axis, from, to] of [
    ["x", left, right],
    ["z", front, back],
  ] as const) {
    const low = cutAt(painted, axis, from);
    const high = cutAt(low.above, axis, to);
    plain.push(...low.below, ...high.above);
    painted = high.below;
  }
  const ends = [(left + right) / 2, (front + back) / 2] as const;
  return {
    painted: [{ corners: painted, ends: [...ends, (right - left) / 2, (back - front) / 2] }],
    plain,
  };
}

const SLAB_TOP = 0.3;
const SLAB_DEEP = 1.9;
function slab(wide: number, deep: number): Member {
  const across: [number, number] = [Math.round(wide / 3), Math.round(deep / 3)];
  return {
    ...{ name: "slab", starts: 0.006 },
    plain: [
      ...block([wide, SLAB_TOP + SLAB_DEEP, deep], [0, -SLAB_DEEP, 0], CONCRETE, {
        ...{ narrows: 0.12, open: true },
      }),
      ...floor([wide - 0.24, deep - 0.24], SLAB_TOP, across, FLOOR),
    ],
    arrives: { about: [0, 0, 0], from: [0, -0.6, 0], grows: [0.5, 1, 0.5] },
  };
}

/** A lamp on a pole. They come last. */
const lamp = (name: string, x: number, z: number, high: number, starts: number): Member => ({
  ...{ name, starts },
  plain: [
    ...rod([x, SLAB_TOP, z], [x, SLAB_TOP + high, z], [0.12, 0.12], IRON, { sides: 3 }),
    ...[-0.24, 0.24].flatMap((side) => [
      ...block([0.36, 0.3, 0.26], [x + side, SLAB_TOP + high, z], IRON),
      ...block([0.28, 0.2, 0.06], [x + side, SLAB_TOP + high + 0.05, z - 0.15], LAMP, {
        shade: 1.6,
      }),
    ]),
  ],
  arrives: { about: [x, SLAB_TOP, z], turn: [z < 0 ? 88 : -88, 0, 0] },
  falls: {
    about: [x, SLAB_TOP, z],
    turn: [z < 0 ? 97 : -97, 0, 0],
    ...{ drop: [0, 0.1, 0], seconds: 0.9 },
  },
});

const TOWER_FOOT = 5.95;
const TOWER_HIGH = 8.4;
const TOP = TOWER_FOOT + TOWER_HIGH;
/** The tower does not stand quite in the middle. */
const TOWER_Z = 0.4;

function headquarters(shapes: Shapes): Member[] {
  const house = placed(shapeFrom(shapes, "house"), [1.32, 0.98, 0.98], [0, 0.26, 0.35]);
  const shell: Shell = {
    ...{ halfWide: 5.75, front: -5.05, back: 5.85, floor: SLAB_TOP, eaves: 4.35, breaks: 1.5 },
    ...{ across: [-1.95, 1.95], along: [-1.6, 2.1] },
  };
  const walls = takeApart(house, shell, [-1.95, 1.95], [0.4], [0.13, 0.52, 0.66]);
  paint(walls, {
    "roof 0 0": [plate([2.7, 0.09, 3.5], [-3.75, 4.88, -2.2])],
    "roof 2 1": [plate([2.7, 0.09, 3.5], [3.75, 4.88, 3.05])],
  });
  const z = TOWER_Z;
  const size: Point = [1.12, TOWER_HIGH / 8.2, 1.12];
  const tower = placed(shapeFrom(shapes, "tower"), size, [0, TOWER_FOOT, z]);
  const [second, third] = [TOWER_FOOT + 2.75, TOWER_FOOT + 5.65];
  const sections = slices(tower, "y", [second, third]);
  const frame = [-1, 1].flatMap((x) =>
    [-1, 1].flatMap((side) => [
      ...rod([2 * x, SLAB_TOP, 2 * side + z], [1.8 * x, 4.9, 1.8 * side + z], [0.42, 0.42], IRON),
      ...rod(
        ...([
          [2 * x, SLAB_TOP + 0.2, 2 * side + z],
          [1.8 * x, 4.5, -1.8 * side + z],
        ] as const),
        ...([[0.16, 0.16], RUST, { sides: 3 }] as const),
      ),
    ]),
  );
  // The strut stands on this one, also when the roof is gone.
  frame.push(...rod([5.1, SLAB_TOP, z], [5.1, 4.9, z], [0.4, 0.4], IRON));
  for (const side of [-1.2, 1.2]) {
    frame.push(
      ...rod([-3.7, SLAB_TOP, z + side], [-3.7, 4.95, z + side], [0.2, 0.2], IRON, { sides: 3 }),
    );
  }
  const axle = TOP + 0.62;
  const wheels = [-1.12, 1.12].map(
    (x, i): Member => ({
      ...{ name: `wheel ${i}`, on: "tower 2", starts: 0.88 + 0.03 * i },
      plain: [
        ...wheel([x, axle, z], 1.08, 0.18),
        ...[-0.3, 0.3].flatMap((side) =>
          rod([x, axle, z + side], [x, axle - 0.75, z + side], [0.3, 0.14], IRON, { sides: 3 }),
        ),
      ],
      arrives: { about: [x, TOP, z], turn: [82, 0, 0] },
    }),
  );
  const topples = { holds: 0.7, seconds: 3.2 };
  const rope = (from: Point, to: Point) =>
    rod(from, to, [0.055, 0.055], RUST, { sides: 3, shade: 0.7 });
  return [
    slab(15, 13),
    {
      ...{ name: "frame", plain: frame, starts: 0.06 },
      arrives: { about: [0, SLAB_TOP, z], grows: [1, 0.05, 1] },
      falls: {
        ...{ about: [0, SLAB_TOP, z], turn: [0, 14, -9], drop: [0.2, 0, 0] },
        ...{ flat: [1.1, 0.3, 1.1], holds: 1.2, seconds: 1.2 },
      },
    },
    ...walls,
    {
      ...{ name: "base", starts: 0.68 },
      plain: [
        ...block([3.9, 1.05, 3.9], [0, 4.85, z], OCHRE, { open: true }),
        ...block([4.1, 0.24, 4.1], [0, 5.82, z], IRON, { shade: 1.2 }),
      ],
      // Its top is there first, for the tower.
      arrives: { about: [0, TOWER_FOOT, z], grows: [0.05, 1, 0.05] },
      falls: {
        ...{ about: [0, 4.85, z], turn: [6, 0, 13], drop: [-0.3, -3.6, 0] },
        ...{ holds: 1.3, seconds: 1.3 },
      },
    },
    {
      ...{ name: "tower 0", plain: sections[0] ?? [], starts: 0.73 },
      arrives: { about: [0, TOWER_FOOT, z], grows: [1, 0.05, 1] },
      // It goes over to the side of the ropes, and lies across what is left of the house.
      falls: {
        ...{ ...topples, about: [-1.2, TOWER_FOOT, z], turn: [0, 0, 94] },
        ...{ drop: [1.4, 2.55 - TOWER_FOOT, 0], slow: 2.6, late: 1.5 },
      },
    },
    {
      ...{ name: "tower 1", on: "tower 0", plain: sections[1] ?? [], starts: 0.78 },
      arrives: { about: [0, second, z], from: [0, -2.7, 0], grows: [0.96, 1, 0.96] },
      falls: { ...topples, about: [-1, second, z], turn: [5, 0, 7], drop: [0, 0, 0], slow: 7 },
    },
    {
      ...{ name: "tower 2", on: "tower 1", plain: sections[2] ?? [], starts: 0.83 },
      arrives: { about: [0, third, z], from: [0, -2.7, 0], grows: [0.96, 1, 0.96] },
      falls: { ...topples, about: [-1, third, z], turn: [-9, 6, 8], drop: [0, 0, 0], slow: 7 },
    },
    {
      ...{ name: "strut", starts: 0.86 },
      plain: [
        ...rod([5.1, 4.8, z], [1.6, TOP - 0.4, z], [1, 0.34], IRON, { shade: 1.25 }),
        ...rod([5.3, 4.9, z], [1.8, TOP - 0.3, z], [0.5, 0.3], RUST, { shade: 1.4 }),
      ],
      // It is pushed up from the roof. Beside the house there may be another one.
      arrives: { about: [5.1, 4.8, z], grows: [0.04, 0.04, 1] },
      falls: {
        ...{ about: [5.1, 4.8, z], turn: [0, 13, 69], drop: [-0.6, -3.5, 1.6] },
        ...{ holds: 0.9, seconds: 2.6 },
      },
    },
    ...wheels.map((one, i): Member => {
      const x = i ? 1.12 : -1.12;
      return { ...one, runs: { by: "turned", spins: [0, 0, i ? -46 : 46], about: [x, axle, z] } };
    }),
    {
      ...{ name: "ropes", starts: 0.93 },
      plain: [
        ...rope([-1.95, TOWER_FOOT, z], [-2.15, axle, z]),
        ...rope([-3.7, 4.8, z - 1.2], [-1.3, axle + 1.05, z]),
        ...rope([1.95, TOWER_FOOT, z], [2.15, axle, z]),
        ...rope([-3.7, 4.8, z + 1.2], [0.9, axle + 1.05, z]),
      ],
      arrives: { about: [0, TOWER_FOOT, z], grows: [1, 0.02, 1] },
      falls: {
        ...{ about: [-3, 4.8, z], turn: [0, 0, 0], drop: [0, -3.6, 0], flat: [1, 0.01, 1] },
        ...{ holds: 0.5, seconds: 0.5 },
      },
    },
    {
      ...{ name: "aerial", on: "tower 2", starts: 0.95 },
      plain: [
        ...rod([0, TOP - 0.1, z + 0.9], [0, TOP + 2.9, z + 0.9], [0.08, 0.08], IRON, { sides: 3 }),
        ...[1.7, 2.3].flatMap((up) =>
          rod([-0.5, TOP + up, z + 0.9], [0.5, TOP + up, z + 0.9], [0.05, 0.05], IRON, {
            sides: 3,
          }),
        ),
      ],
      arrives: { about: [0, TOP, z + 0.9], grows: [1, 0.02, 1] },
      falls: {
        ...{ about: [0, TOP, z + 0.9], turn: [40, 0, 0], drop: [0, 0, 0] },
        ...{ holds: 2.6, seconds: 0.8 },
      },
    },
    {
      // With the plate that it stands on.
      ...{ name: "chimney", on: "roof 0 1", starts: 0.7 },
      plain: [
        ...rod([-4.6, 4.7, 4.3], [-4.6, 7.2, 4.3], [0.6, 0.6], IRON, { sides: 7 }),
        ...rod([-3.6, 4.7, 4.7], [-3.6, 6.3, 4.7], [0.42, 0.42], RUST, { sides: 7 }),
      ],
      arrives: { about: [-4.6, 4.7, 4.3], turn: [80, 0, 0] },
      falls: {
        ...{ about: [-4.6, 4.8, 4.3], turn: [14, 0, -86], drop: [0.4, 0.2, 0], seconds: 1.1 },
      },
    },
    {
      ...{ name: "store", starts: 0.6 },
      plain: block([1.5, 1.7, 3.4], [6.55, SLAB_TOP, 3.4], CONCRETE, { narrows: 0.1 }),
      painted: [plate([1.3, 0.07, 1.8], [6.55, SLAB_TOP + 1.7, 3.4], CONCRETE)],
      arrives: { about: [6.55, SLAB_TOP, 3.4], from: [0, 2.2, 0] },
      falls: {
        ...{ about: [6.55, SLAB_TOP, 3.4], turn: [0, 6, -7], drop: [0, -0.5, 0], seconds: 0.8 },
      },
    },
    lamp("lamp 0", -6.9, -5.9, 3.3, 0.9),
    lamp("lamp 1", 6.9, -5.9, 3.3, 0.94),
  ];
}

function shiftHouse(shapes: Shapes): Member[] {
  const house = placed(shapeFrom(shapes, "shift_house"), [1.02, 1.08, 1.02], [0, 0.26, -0.15]);
  const shell: Shell = {
    ...{ halfWide: 4.9, front: -3.2, back: 3.55, floor: SLAB_TOP, eaves: 3.05, breaks: 1.25 },
    ...{ across: [-1.7, 1.7], along: [0.2] },
  };
  const walls = takeApart(house, shell, [0], [], [0.2, 0.6, 0.72]);
  const corner = (x: number, z: number) => plate([1.5, 0.08, 1.7], [x, 3.5, z]);
  paint(walls, {
    "roof 0 0": [corner(-4.1, -2), corner(-4.1, 2.65)],
    "roof 1 0": [corner(4.1, -2), corner(4.1, 2.65)],
  });
  const z = 0.2;
  const [rim, high] = [4.35, 6.45];
  const ring = placed(shapeFrom(shapes, "ring"), [0.84, 1.36, 0.84], [-0.7, 0.26, z - 0.7]);
  const well = [
    ...disc([0, rim - 0.55, z], 3.15, RUST, 0.12),
    // The ring is open where the house was in the picture it was made from.
    ...rod([0, SLAB_TOP, z], [0, rim - 0.6, z], [5.5, 5.5], CONCRETE, { sides: 12 }),
  ];
  const legs = [-1, 1].flatMap((x) => [
    ...[-1, 1].flatMap((side) =>
      rod(
        [1.45 * x, rim - 0.6, 1.45 * side + z],
        [1.45 * x, high, 1.45 * side + z],
        [0.2, 0.2],
        IRON,
      ),
    ),
    ...rod([1.45 * x, high, z - 1.55], [1.45 * x, high, z + 1.55], [0.2, 0.2], IRON),
    ...rod([-1.45, high, 1.45 * x + z], [1.45, high, 1.45 * x + z], [0.2, 0.2], IRON),
    ...rod([-1.45, high, 0.3 * x + z], [1.45, high, 0.3 * x + z], [0.16, 0.24], IRON),
  ]);
  const axle = high + 0.6;
  return [
    slab(11, 9),
    {
      ...{ name: "shaft", plain: [...ring, ...well], starts: 0.08 },
      arrives: { about: [0, SLAB_TOP, z], from: [0, -4.4, 0] },
      falls: {
        ...{ about: [0, SLAB_TOP, z], turn: [3, 0, -4], drop: [0, -0.3, 0] },
        ...{ flat: [1.04, 0.42, 1.04], holds: 0.8, seconds: 1.1 },
      },
    },
    ...walls,
    {
      ...{ name: "head", plain: legs, starts: 0.76 },
      arrives: { about: [0, rim - 0.6, z + 1.45], turn: [84, 0, 0] },
      falls: {
        ...{ about: [0, rim - 0.6, z - 1.45], turn: [-83, 0, 8], drop: [0, -3.1, 0] },
        ...{ holds: 0.6, seconds: 2, slow: 2.6 },
      },
    },
    {
      ...{ name: "wheel", on: "head", plain: wheel([0, axle, z], 0.7, 0.2), starts: 0.84 },
      arrives: { about: [0, high, z], turn: [82, 0, 0] },
      runs: { by: "lift", spins: [0, 0, 620], about: [0, axle, z] },
    },
    {
      ...{ name: "cage", starts: 0.9 },
      plain: [
        ...placed(shapeFrom(shapes, "cage"), [1.08, 0.92, 1.08], [0, 4.1, z]),
        ...rod([0, 6.1, z], [0, axle - 0.2, z], [0.08, 0.08], RUST, { sides: 3 }),
      ],
      arrives: { about: [0, 4.1, z], from: [0, -3.4, 0] },
      falls: {
        ...{ about: [0, 4.1, z], turn: [0, 20, 24], drop: [0.3, -2.9, 0] },
        ...{ holds: 0.3, seconds: 0.9 },
      },
      runs: { by: "lift", goes: [0, 3.4, 0] },
    },
    lamp("lamp 0", -5.05, -4.05, 2.6, 0.88),
    lamp("lamp 1", 5.05, -4.05, 2.6, 0.93),
  ];
}

function conversionYard(shapes: Shapes): Member[] {
  const z = -2.3;
  const deck = placed(shapeFrom(shapes, "deck"), [1.12, 0.8, 0.98], [0, 0.26, z]);
  // Its roof is almost white in the picture that it was made from.
  const shed = placed(shapeFrom(shapes, "shed"), [1.55, 1.08, 1], [0, 0.26, 5.15]).map(
    (corner) => ({ ...corner, shade: 0.8 * corner.shade }),
  );
  const bays = slices(shed, "x", [-3.9, 0, 3.9]);
  const crane = placed(shapeFrom(shapes, "crane"), [1.18, 1, 1], [0, 0.4, z]);
  const { below: legs, above: beam } = cutAt(crane, "y", 8.75);
  const feet = slices(legs, "x", [0]);
  const [track, hangs] = [9.95, 6.4];
  return [
    slab(18, 15),
    {
      ...{ name: "deck", plain: deck, starts: 0.08 },
      arrives: { about: [0, SLAB_TOP, z], grows: [0.05, 1, 1] },
      falls: {
        ...{ about: [0, SLAB_TOP, z], turn: [0, 0, 1.5], drop: [0, -0.12, 0] },
        ...{ holds: 0.5, seconds: 0.7 },
      },
    },
    ...bays.map((bay, i): Member => {
      const x = -5.85 + 3.9 * i;
      const isPainted = i === 1 || i === 2;
      return {
        ...{ name: `shed ${i}`, starts: 0.16 + 0.1 * i },
        ...(isPainted ? band(bay, [-2.9, 2.9], [4, 6.6], 2.6) : { plain: bay }),
        arrives: { about: [x, SLAB_TOP, 7.2], turn: [84, 0, 0] },
        falls: {
          ...{ about: [x, SLAB_TOP, 7], turn: [-9 - 4 * (i % 2), 0, i % 2 ? 7 : -6] },
          ...{ drop: [0, 0, 0], flat: [1.03, 0.3 + 0.08 * (i % 3), 1], seconds: 1.1 },
        },
      };
    }),
    ...feet.map((leg, i): Member => {
      const x = i ? 5.9 : -5.9;
      return {
        ...{ name: `legs ${i}`, plain: leg, starts: 0.55 + 0.07 * i },
        arrives: { about: [x, 0.4, z], turn: [0, 0, i ? 86 : -86] },
        falls: {
          ...{ about: [x, 0.4, z], turn: [82 + 3 * i, 0, i ? -5 : 4], drop: [0, 0.9, 0] },
          ...{ holds: 0.7, seconds: 2.4, slow: 2.6 },
        },
      };
    }),
    {
      ...{ name: "beam", on: "legs 0", plain: beam, starts: 0.7 },
      // Like a drawbridge, down onto the other legs.
      arrives: { about: [-4.5, 8.75, z], turn: [0, 0, 82] },
    },
    {
      ...{ name: "trolley", on: "beam", starts: 0.78 },
      plain: block([1.9, 0.6, 2.2], [0, track - 0.05, z + 0.25], YELLOW, { narrows: 0.1 }),
      painted: [plate([1.7, 0.08, 2], [0, track + 0.55, z + 0.25], YELLOW)],
      // From one end of the beam.
      arrives: { about: [0, track, z], from: [-4.6, 0, 0] },
      runs: { by: "worked", goes: [3.3, 0, 0], pace: 0.55 },
    },
    {
      ...{ name: "plate", on: "trolley", starts: 0.82 },
      // One more piece of armour for the machine below it.
      plain: [
        ...[-0.6, 0.6].flatMap((x) =>
          rod([x, hangs + 0.9, z + 1.15], [0.2 * x, track, z + 1.15], [0.07, 0.07], RUST, {
            ...{ sides: 3, shade: 0.8 },
          }),
        ),
        ...block([2.3, 1, 0.24], [0, hangs, z + 1.15], STEEL, { narrows: 0.04, shade: 0.9 }),
      ],
      arrives: { about: [0, track, z], grows: [1, 0.05, 1] },
      falls: {
        ...{ about: [0, track, z], turn: [0, 0, 0], drop: [0, 0, 0], flat: [1, 0.05, 1] },
        ...{ holds: 0.7, seconds: 0.5 },
      },
      runs: { by: "worked", goes: [0, 0.8, 0], pace: 1.27 },
    },
    {
      ...{ name: "machine", starts: 0.88 },
      plain: placed(shapeFrom(shapes, "digger"), [1.05, 1.05, 0.98], [0, 0.5, z]),
      arrives: { about: [0, 0.5, z], from: [0, 0, -2.5] },
      falls: {
        ...{ about: [0, 0.5, z], turn: [3, 9, 8], drop: [0, -0.2, 0], flat: [1, 0.86, 1] },
        ...{ holds: 1.6, seconds: 0.6 },
      },
    },
    lamp("lamp 0", -8.5, -6.9, 3, 0.92),
    lamp("lamp 1", 8.5, 6.9, 4.4, 0.95),
  ];
}

export const BUILDINGS: Readonly<Record<GuildKind, (shapes: Shapes) => Member[]>> = {
  headquarters,
  shift_house: shiftHouse,
  conversion_yard: conversionYard,
};
