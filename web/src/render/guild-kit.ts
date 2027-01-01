/** What all buildings of the mining guild are put together with. */

import * as THREE from "three";
import type { Turn } from "./building-life.ts";
import type { Ends } from "./building-mesh.ts";
import {
  block,
  CONCRETE,
  FLOOR,
  floor,
  IRON,
  LAMP,
  OCHRE,
  type Point,
  rod,
} from "./guild-shapes.ts";
import { type Axis, type Corner, cornersOf, cutAt } from "./mesh-cut.ts";
import type { Shapes } from "./moving-model.ts";

/** An axis that is as long as the angle in degrees. */
export type Turned = Point;

/** How it is before it is in its place. */
export interface Arrival {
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

/** A way that something goes again and again, in the order of the stops. */
export interface Ride {
  /** When it is where, out of the time for all of it. */
  stops: readonly (readonly [when: number, where: Point])[];
  /** Seconds, and how far on it is compared to one that has just begun. */
  lasts: number;
  ahead: number;
}

/** How it moves while it stands. */
export interface Run {
  /**
   * Seconds of work, seconds in which it was not broken, how far the cage is
   * down, or where its gun points, in degrees.
   */
  by: "worked" | "turned" | "lift" | "facing";
  /** Around a point, for each of those. */
  spins?: Turned;
  about?: Point;
  /** From the first stop, which is where it is in the model. */
  rides?: Ride;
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

/** Turned so many degrees to the outside on one of four sides: right, back, left and front. */
export const outwards = (side: number, degrees: number): Turned =>
  side % 2 === 0
    ? [0, 0, side === 0 ? -degrees : degrees]
    : [side === 1 ? degrees : -degrees, 0, 0];

/** Another size and another place. */
export function placed(corners: readonly Corner[], size: Point, by: Point): Corner[] {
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

export function shapeFrom(shapes: Shapes, name: string): Corner[] {
  const shape = shapes(name);
  if (!shape) throw new Error(`there is no ${name}`);
  return cornersOf(shape);
}

/** In as many pieces as there are places to cut, and one more. */
export function slices(corners: Corner[], axis: Axis, places: readonly number[]): Corner[][] {
  const pieces: Corner[][] = [];
  let rest = corners;
  for (const place of places) {
    const { below, above } = cutAt(rest, axis, place);
    pieces.push(below);
    rest = above;
  }
  return [...pieces, rest];
}

/** A painted plate. Where the paint has come off it is like the roof below it. */
export const plate = (size: Point, at: Point, surface = OCHRE): Painted => ({
  corners: block(size, at, surface),
  ends: [at[0], at[2], size[0] / 2, size[2] / 2],
});

export const SLAB_TOP = 0.3;
const SLAB_DEEP = 1.9;
export function slab(wide: number, deep: number): Member {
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
export const lamp = (name: string, x: number, z: number, high: number, starts: number): Member => ({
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
