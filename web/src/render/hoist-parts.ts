/**
 * What the hoist of the mining guild consists of: a headframe over a shaft, a
 * cage with drums of fuel, and the deck where the lifters land. All of it
 * stands on sleepers. In metres around its middle, with the front towards -z.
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
import { type Patch, type Point, patchesOf, quad, rod } from "./guild-shapes.ts";
import type { Corner } from "./mesh-cut.ts";
import type { Shapes } from "./moving-model.ts";

const patch = patchesOf({ width: 2048, height: 2048 });
const STEEL = patch(4, 1540, 250, 1690);
const TIMBER = patch(4, 1700, 250, 1788);
const GREY = patch(262, 1542, 378, 1786);
const GLASS = patch(390, 1606, 440, 1656);
const DARK = patch(454, 1606, 506, 1656);

/** The sleepers lie on the slab, and everything else on them. */
const FLOOR = SLAB_TOP + 0.24;
const DECK = { top: FLOOR + 0.89, z: -2.4, half: 3.85, front: -5.37, back: 0.66 };
/** The ring that one lands in. */
const RING = { inner: 1.8, outer: 2.46, steps: 8 };
const AXLE = { y: FLOOR + 5.365, z: 2.74, radius: 0.98, x: 0.69 };
/** How high the cage is, where its ropes are, and how far down it goes. */
const CAGE = { bottom: FLOOR + 1.17, top: FLOOR + 3.02, z: 2.18, goes: 3.25 };
const SHAFT = { left: -1.75, right: 1.9, front: 0.95, back: 3.75 };

/** A quarter of a level ring, from one side of the building to its front or back. */
function arc(from: number, y: number): Painted {
  const at = (i: number, out: number): Point => {
    const angle = ((from + (90 * i) / RING.steps) * Math.PI) / 180;
    return [out * Math.cos(angle), y, DECK.z - out * Math.sin(angle)];
  };
  return {
    corners: Array.from({ length: RING.steps }, (_, i) =>
      quad(
        [at(i, RING.inner), at(i, RING.outer), at(i + 1, RING.outer), at(i + 1, RING.inner)],
        STEEL,
        1.5,
      ),
    ).flat(),
    ends: [0, DECK.z, RING.outer, RING.outer],
  };
}

/** Posts from one point to the next, with two bars. */
function rail(points: readonly Point[], high = 0.55): Corner[] {
  const thin = [[0.07, 0.07], GREY, { sides: 3 }] as const;
  const up = ([x, y, z]: Point, by: number): Point => [x, y + by, z];
  return points.flatMap((point, i) => {
    const next = points[i + 1];
    const bars = next
      ? [0.5, 1].map((t) => rod(up(point, t * high), up(next, t * high), ...thin))
      : [];
    return [...rod(point, up(point, high), ...thin), ...bars.flat()];
  });
}

function members(shapes: Shapes): Member[] {
  const lifted = (name: string) => placed(shapeFrom(shapes, name), [1, 1, 1], [0, FLOOR, 0]);
  const halves = slices(lifted("deck"), "x", [0]).map((half) => slices(half, "z", [DECK.z]));
  const quarters = [0, 1].flatMap((right) => [1, 0].map((back) => ({ right, back })));
  const deck = quarters.map(({ right, back }, n): Member => {
    const side = right ? 1 : -1;
    const z = back ? DECK.back - 1.5 : DECK.front + 1.5;
    return {
      ...{ name: `deck ${n}`, plain: halves[right]?.[back] ?? [], starts: 0.14 + 0.05 * n },
      painted: [arc(right ? (back ? 270 : 0) : back ? 180 : 90, DECK.top + 0.035)],
      // It hangs on its outer edge, and is let down.
      arrives: { about: [side * DECK.half, FLOOR, z], turn: [0, 0, -82 * side] },
      falls: {
        ...{ about: [side * 2.2, FLOOR, z], turn: [back ? -4 : 5, 0, side * (n % 3 ? 5 : -6)] },
        ...{ drop: [0, -0.1, 0], flat: [1, 0.5, 1], seconds: 0.8 },
      },
    };
  });
  const y = DECK.top;
  const rails = [-1, 1].map((side, i): Member => {
    const [x, front] = [side * (DECK.half - 0.05), DECK.front + 0.1];
    return {
      ...{ name: `rail ${i}`, on: `deck ${i * 2 + 1}`, starts: 0.7 + 0.03 * i },
      plain: rail([
        [x - side * 2, y, front],
        [x, y, front],
        [x, y, front + 1.9],
      ]),
      arrives: { about: [x, y, front], grows: [1, 0.05, 1] },
      falls: {
        ...{ about: [x, y, front], turn: [0, 0, -84 * side], drop: [0, -0.5, 0], seconds: 0.8 },
      },
    };
  });
  const legs = [-1, 1].map((side, i): Member => {
    const x = side * 4.3;
    return {
      ...{ name: `legs ${i}`, plain: lifted(`legs-${i}`), starts: 0.4 + 0.06 * i },
      arrives: { about: [x, FLOOR, 4.4], turn: [86, 0, 0] },
      // Forwards, over the shaft and the deck.
      falls: {
        ...{ about: [x, FLOOR, 1], turn: [-85 - 2 * i, 0, i ? 4 : -3], drop: [0, 0.75, 0] },
        ...{ flat: [1.04, 0.96, 0.36], holds: 0.6, seconds: 2.2, slow: 2.6 },
      },
    };
  });
  const wheels = [0, 1].map(
    (i): Member => ({
      ...{ name: `wheel ${i}`, on: "beam", plain: lifted(`wheel-${i}`), starts: 0.58 + 0.04 * i },
      arrives: { about: [0, AXLE.y - 0.5, AXLE.z], turn: [0, 0, i ? -80 : 80] },
      runs: {
        ...{ by: "lift", about: [0, AXLE.y, AXLE.z] },
        spins: [(-180 * CAGE.goes) / (Math.PI * AXLE.radius), 0, 0],
      },
    }),
  );
  const rope = (from: Point, to: Point) =>
    rod(from, to, [0.06, 0.06], GREY, { sides: 3, shade: 0.6 });
  const hangs = AXLE.z - AXLE.radius;
  const ropes = AXLE.y - CAGE.top;
  const { left, right, front, back } = SHAFT;
  const metal = { metal: GREY, glass: GLASS };
  return [
    slab(12, 12, { sides: TIMBER, top: TIMBER }),
    {
      ...{ name: "sleepers", plain: lifted("base"), starts: 0.06 },
      arrives: { about: [0, SLAB_TOP, 0], grows: [0.05, 1, 1] },
    },
    ...deck,
    {
      name: "shaft",
      plain: [
        ...lifted("kerb"),
        ...quad(
          [
            [left, FLOOR + 0.1, back],
            [right, FLOOR + 0.1, back],
            [right, FLOOR + 0.1, front],
            [left, FLOOR + 0.1, front],
          ],
          ...([DARK, 0.3] satisfies [Patch, number]),
        ),
      ],
      starts: 0.35,
      arrives: { about: [0, FLOOR, CAGE.z], from: [0, -1.15, 0] },
      falls: {
        ...{ about: [0, FLOOR, CAGE.z], turn: [0, 0, 2], drop: [0, -0.1, 0], flat: [1, 0.6, 1] },
        ...{ holds: 1, seconds: 0.9 },
      },
    },
    ...legs,
    {
      ...{ name: "beam", on: "legs 0", plain: lifted("beam"), starts: 0.52 },
      // It is pulled up between the legs.
      arrives: { about: [0, FLOOR + 5, AXLE.z], from: [0, -3.5, 0] },
    },
    ...wheels,
    {
      ...{ name: "winch", plain: lifted("winch"), starts: 0.66 },
      arrives: { about: [3.1, FLOOR, AXLE.z], from: [2.6, 0, 0] },
      falls: {
        ...{ about: [3.1, FLOOR, AXLE.z], turn: [6, 12, -9], drop: [0.2, -0.1, 0.2], seconds: 0.7 },
      },
    },
    ...rails,
    {
      ...{ name: "ramp", plain: lifted("ramp"), starts: 0.77 },
      arrives: { about: [0, y, -0.83], turn: [-70, 0, 0] },
      falls: {
        ...{ about: [0, y, -0.83], turn: [3, 9, 8], drop: [0.2, -0.45, 0], seconds: 0.8 },
      },
    },
    {
      ...{ name: "ropes", starts: 0.82 },
      plain: [-AXLE.x, AXLE.x].flatMap((x) =>
        rope([x, AXLE.y + 0.2, AXLE.z + AXLE.radius], [2.75, FLOOR + 0.95, AXLE.z + 0.2]),
      ),
      arrives: { about: [2.75, FLOOR + 0.95, AXLE.z], grows: [0.05, 0.05, 0.05] },
      falls: {
        ...{ about: [2.75, FLOOR + 0.9, AXLE.z], turn: [0, 0, 0], drop: [0, -0.6, 0] },
        ...{ flat: [1, 0.02, 1], holds: 0.3, seconds: 0.6 },
      },
    },
    {
      // It comes up out of the shaft.
      ...{ name: "cage", plain: lifted("cage"), starts: 0.87 },
      arrives: { about: [0, CAGE.bottom, CAGE.z], from: [0, -CAGE.goes, 0] },
      falls: {
        ...{ about: [0, CAGE.bottom, CAGE.z], turn: [5, 8, 11], drop: [0, -2.4, 0] },
        ...{ holds: 0.4, seconds: 0.7 },
      },
      runs: { by: "lift", goes: [0, CAGE.goes, 0] },
    },
    {
      ...{ name: "cage ropes", starts: 0.9 },
      plain: [-AXLE.x, AXLE.x].flatMap((x) => rope([x, CAGE.top, hangs], [x, AXLE.y, hangs])),
      arrives: { about: [0, AXLE.y, hangs], grows: [1, 0.05, 1] },
      falls: {
        ...{ about: [0, CAGE.top, hangs], turn: [0, 0, 0], drop: [0, -2.9, 0], flat: [1, 0.01, 1] },
        ...{ holds: 0.3, seconds: 0.5 },
      },
      runs: {
        ...{ by: "lift", about: [0, AXLE.y, hangs] },
        stretches: [1, (ropes + CAGE.goes) / ropes, 1],
      },
    },
    lamp("lamp 0", -5.2, 4.9, 2.6, 0.92, metal),
    lamp("lamp 1", 5.2, -5.1, 2.6, 0.95, metal),
  ];
}

export const HOIST: Design = {
  ...{ footprint: [12, 12], members },
  lands: [{ ruined: 0.6, x: 0, z: -2.5, wide: 9 }],
};
