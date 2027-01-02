/**
 * What the landing pad of the Regulars consists of: an octagon of plates behind
 * walls that stop a blast, with a ramp, a box for who talks to the pilots, fuel
 * and rockets. In metres around its middle, with the front towards -z.
 */

import {
  type Design,
  lamp,
  type Member,
  type Painted,
  placed,
  SLAB_TOP,
  shapeFrom,
  slab,
  slices,
} from "./guild-kit.ts";
import { block, type Point, patchesOf } from "./guild-shapes.ts";
import { type Corner, cutAt } from "./mesh-cut.ts";
import type { Shapes } from "./moving-model.ts";

const patch = patchesOf({ width: 2048, height: 1536 });
const CONCRETE = patch(1540, 1028, 1788, 1276);
const PLATE = patch(1796, 1028, 2044, 1276);
const GLASS = patch(1542, 1286, 1594, 1338);

/** Lower than they were made, as shots go over more than that. */
const [WALL_HIGH, DECK_HIGH, BOX_HIGH] = [0.66, 0.78, 0.86];
/** The middle of the octagon, how high it is, and where its rim begins and ends on each side. */
const DECK = { x: -0.06, z: 0.62, top: SLAB_TOP + 1.2, inner: 5.02, outer: 5.78 };
/** So far along the rim there is paint, from the middle of each side. */
const BAND = { from: 0.12, to: 2.72 };
/** Where the walls break. */
const BREAKS_M = SLAB_TOP + 1;

/** Soldiers look after their paint better than miners do: less of it has come off at the edges. */
const KEPT_M = 0.08;
const plate = (x: number, z: number, wide: number, deep: number, y: number): Painted => ({
  corners: block([wide, 0.05, deep], [x, y, z], PLATE, { shade: 1.4 }),
  ends: [x, z, wide / 2 + KEPT_M, deep / 2 + KEPT_M],
});

/** The walls: which way each of them faces, and a point below its outer edge. */
const WALLS: readonly {
  name: string;
  way: readonly [number, number];
  foot: readonly [number, number];
}[] = [
  { name: "wall-2", way: [0, 1], foot: [-0.5, 9.3] },
  { name: "wall-1", way: [-1, 0], foot: [-9.3, 1.2] },
  { name: "wall-3", way: [Math.SQRT1_2, Math.SQRT1_2], foot: [6.3, 7] },
  { name: "wall-0", way: [-Math.SQRT1_2, -Math.SQRT1_2], foot: [-7.4, -4.9] },
];

function members(shapes: Shapes): Member[] {
  const lifted = (name: string, high = 1, by = 0): Corner[] =>
    placed(shapeFrom(shapes, name), [1, high, 1], [0, SLAB_TOP - 0.03 + by, 0]);
  // What stands higher belonged to the walls.
  const plates = cutAt(lifted("deck", DECK_HIGH), "y", DECK.top + 0.16).below;
  const halves = slices(plates, "x", [DECK.x]).map((half) => slices(half, "z", [DECK.z]));
  const quarters = [1, 0].flatMap((back) => [0, 1].map((right) => ({ right, back })));
  const deck = quarters.map(({ right, back }, n): Member => {
    const [x, z] = [right ? 1 : -1, back ? 1 : -1];
    const [rim, wide] = [(DECK.inner + DECK.outer) / 2, DECK.outer - DECK.inner];
    const [along, long] = [(BAND.from + BAND.to) / 2, BAND.to - BAND.from];
    const y = DECK.top + 0.01;
    return {
      ...{ name: `deck ${n}`, starts: 0.07 + 0.08 * n },
      plain: [
        ...(halves[right]?.[back] ?? []),
        // Lights around the circle that one lands in.
        ...[25, 65].flatMap((degrees) => {
          const angle = (degrees * Math.PI) / 180;
          const at: Point = [
            DECK.x + x * 4.35 * Math.cos(angle),
            DECK.top,
            DECK.z + z * 4.35 * Math.sin(angle),
          ];
          return block([0.24, 0.12, 0.24], at, GLASS, { narrows: 0.05, shade: 1.6 });
        }),
      ],
      painted: [
        plate(DECK.x + x * along, DECK.z + z * rim, long, wide, y),
        plate(DECK.x + x * rim, DECK.z + z * along, wide, long, y),
      ],
      // Its frame stands on edge, and is let down.
      arrives: { about: [x * 6.5, SLAB_TOP, z * 3.5], turn: [0, 0, -70 * x] },
      falls: {
        ...{
          about: [x * 3.3, SLAB_TOP, z * 3.3],
          turn: [(n % 3 ? 7 : -6) * z, 4 * (n % 2), (n % 2 ? 6 : -7) * x],
        },
        ...{ drop: [0.2 * x, -0.15, 0.2 * z], flat: [1, 0.6, 1], seconds: 0.9 },
      },
    };
  });
  const walls = WALLS.map(({ name, way: [x, z], foot }, n): Member => {
    const { below: stump, above: wall } = cutAt(lifted(name, WALL_HIGH), "y", BREAKS_M, 0.35);
    const tips = (degrees: number): Point => [degrees * z, 0, -degrees * x];
    const at = (y: number, out = 0): Point => [foot[0] + out * x, y, foot[1] + out * z];
    return {
      ...{ name: `wall ${n}`, plain: wall, stump, leans: tips(n % 2 ? 7 : -5) },
      starts: 0.38 + 0.08 * n,
      arrives: { about: at(SLAB_TOP), turn: tips(84) },
      falls: {
        ...{ about: at(BREAKS_M, -0.5), turn: tips(n % 2 ? 99 : 92), seconds: 1.3, slow: 2.3 },
        // Two of them stand until the end.
        ...(n % 2 ? {} : { holds: 0.25 + 0.15 * n }),
        drop: [-0.5 * x, 0.35 - BREAKS_M, -0.5 * z],
      },
    };
  });
  const surfaces = { metal: PLATE, glass: GLASS };
  const box: Point = [7.9, SLAB_TOP, -0.2];
  const top = SLAB_TOP - 0.03 + 3.18 * BOX_HIGH;
  const bags = lifted("bags");
  return [
    slab(19, 19, { sides: CONCRETE, top: CONCRETE }),
    ...deck,
    ...walls,
    {
      ...{ name: "ramp", plain: lifted("ramp", 0.74, 0.27), starts: 0.7 },
      arrives: { about: [0, SLAB_TOP, -5.7], turn: [72, 0, 0] },
      falls: {
        ...{ about: [0, SLAB_TOP, -7.5], turn: [0, 5, 4], drop: [0, -0.1, 0], flat: [1, 0.5, 1] },
        ...{ seconds: 0.7 },
      },
    },
    {
      ...{ name: "control", plain: lifted("control", BOX_HIGH), starts: 0.74 },
      painted: [plate(7.95, -0.22, 1.7, 1.9, top - 0.02)],
      arrives: { about: box, from: [2.6, 0, 0] },
      falls: {
        ...{ about: box, turn: [5, 0, -8], drop: [0.1, -0.1, 0], flat: [1.05, 0.46, 1.05] },
        ...{ holds: 0.5, seconds: 0.9 },
      },
    },
    {
      ...{ name: "tank", plain: lifted("tank", 0.9), starts: 0.8 },
      arrives: { about: [7.2, SLAB_TOP, -4.4], from: [2.4, 0, -2] },
      falls: {
        ...{ about: [7.2, SLAB_TOP, -4.4], turn: [7, 16, 12], drop: [0.3, -0.3, -0.2] },
        ...{ flat: [1.04, 0.72, 1], seconds: 0.8 },
      },
    },
    {
      ...{ name: "rack", plain: lifted("rack", 0.9), starts: 0.84 },
      arrives: { about: [4.8, SLAB_TOP, -6], from: [0, 0, -3.2] },
      falls: {
        ...{ about: [4.15, SLAB_TOP, -6], turn: [0, 8, 84], drop: [0, 0.05, 0], seconds: 0.9 },
      },
    },
    ...[0, 1].map((i): Member => {
      const at: Point = [i ? 8 : -8, SLAB_TOP, i ? -7.9 : -6.1];
      // Those on the right are the same ones, seen from behind.
      const own = i ? turnedRound(bags, [0, -7]) : bags;
      return {
        ...{ name: `bags ${i}`, plain: own, starts: 0.88 + 0.03 * i },
        arrives: { about: at, grows: [0.4, 0.05, 0.4] },
        falls: {
          ...{ about: at, turn: [0, 12, 0], drop: [0, -0.02, 0], flat: [1.15, 0.5, 1.15] },
          ...{ seconds: 0.6 },
        },
      };
    }),
    lamp("lamp 0", -9, -9, 3, 0.93, surfaces),
    lamp("lamp 1", 9, 2.6, 3, 0.95, surfaces),
  ];
}

/** By half a turn about an upright line. */
function turnedRound(corners: readonly Corner[], [x, z]: readonly [number, number]): Corner[] {
  return corners.map(({ at, normal, uv, shade }) => ({
    at: at.clone().set(2 * x - at.x, at.y, 2 * z - at.z),
    normal: normal.clone().set(-normal.x, normal.y, -normal.z),
    ...{ uv, shade },
  }));
}

export const LANDING_PAD: Design = {
  ...{ footprint: [19, 19], members },
  lands: [
    { ruined: 0.33, x: -0.5, z: 10, wide: 8 },
    { ruined: 0.38, x: 7.5, z: 8.2, wide: 8 },
  ],
};
