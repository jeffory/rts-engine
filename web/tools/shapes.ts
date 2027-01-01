/**
 * Exact shapes for what turns or rolls, as generated wheels are not quite round
 * and would wobble. Their surfaces are fields of a picture. In metres, facing -z.
 */

import type { vec3 } from "@gltf-transform/core";
import { Vector3 } from "three";
import { linkOf } from "../src/render/vehicle/rig.ts";
import type { Part } from "./model-parts.ts";

/** Left, top, right and bottom in the picture, from 0 to 1. */
export type Field = readonly [number, number, number, number];
type Shape = Omit<Part, "picture">;

/** One ring of a turned body, from one point of its outline to the next. */
type Cover = Disc | Strip;
/** Seen from the side. The field ends `reach` from the middle, and `half` of it may be used twice. */
interface Disc {
  disc: Field;
  reach: number;
  half?: true;
}
/** Rolled out, so many sides for each time that it goes through the field. */
interface Strip {
  strip: Field;
  every: number;
}

/** What a lathe makes. */
export interface Turned {
  at: vec3;
  axis: "x" | "y" | "z";
  sides: number;
  /** How far along the axis and how far from it, in the direction of the axis. */
  outline: readonly (readonly [along: number, radius: number])[];
  covers: readonly Cover[];
  /** Degrees that its front end, or its top, is lowered by. */
  tilt?: number;
}

/** A piece of a picture, and what it shows: from there to there, in metres. */
interface Window {
  field: Field;
  from: readonly [number, number];
  to: readonly [number, number];
}

/** A plate of some width, with corners as (z, y) that bulge outwards everywhere. */
export interface Beam {
  x: number;
  width: number;
  profile: readonly (readonly [z: number, y: number])[];
  /** Seen from the side as (z, y), and from above as (z, x). */
  side: Window;
  top: Window;
  /** For its ends and what faces down. */
  rest: Field;
}

/** A flat plate with corners that bulge outwards everywhere, seen from ahead. */
export interface Plate {
  outline: readonly vec3[];
  thick: number;
  /** Both show the same places as (x, y). */
  front: Window;
  back: Window;
  edge: Field;
}

/** A straight bar between two places. */
export interface Rod {
  from: vec3;
  to: vec3;
  radius: number;
  sides: number;
  field: Field;
}

/** Bent teeth around a wheel that turns about the x axis, forwards at the top. */
export interface Picks {
  at: vec3;
  /** Whether it turns about the z axis instead. Along that is ahead then. */
  ahead?: true;
  /** Where each row is along the axis, and how many teeth it has. */
  rows: readonly number[];
  each: number;
  radius: number;
  length: number;
  width: number;
  /** How much further along the axis their tips are. */
  lean?: number;
  field: Field;
}

/** The blades of a rotor that turns about the y axis. */
export interface Blades {
  at: vec3;
  count: number;
  /** Where they begin and end, from the middle. */
  from: number;
  to: number;
  wide: number;
  thick: number;
  /** How much higher one edge is than the other. */
  raised: number;
  field: Field;
  /** The last tenth has another colour. */
  tip: Field;
}

/** The links of one track, in four runs: bottom, back, top and front. */
export interface Belt {
  /** Of the middle, and how broad it is. */
  x: number;
  width: number;
  /** The middle of its rear end and the radius of both, to the middle of the links. */
  rear: number;
  radius: number;
  /** The length of a link follows from how many go around an end. */
  around: number;
  along: number;
  thick: number;
  field: Field;
  edge: Field;
  /** What fills the inside, seen from outside. */
  frame: Field;
  /** Also seen from the other side, for a machine with room under its belly. */
  closed?: true;
}

class Surface {
  readonly #position: number[] = [];
  readonly #uvs: number[] = [];
  readonly #index: number[] = [];

  /** A flat face. Its corners go round anticlockwise, seen from outside. */
  face(corners: readonly vec3[], uvs: readonly (readonly [number, number])[]): void {
    const first = this.#position.length / 3;
    this.#position.push(...corners.flat());
    this.#uvs.push(...uvs.flat());
    for (let i = 2; i < corners.length; i++) this.#index.push(first, first + i - 1, first + i);
  }

  /** All of a field on a face with four corners. */
  quad(corners: readonly [vec3, vec3, vec3, vec3], [left, top, right, bottom]: Field): void {
    this.face(corners, [
      [left, bottom],
      [right, bottom],
      [right, top],
      [left, top],
    ]);
  }

  finish(): Shape {
    const [position, uvs] = [Float32Array.from(this.#position), Float32Array.from(this.#uvs)];
    return { position, uvs, index: Uint32Array.from(this.#index) };
  }
}

export function turned({ at: [x, y, z], axis, sides, outline, covers, tilt = 0 }: Turned): Shape {
  const [lean, raise] = [Math.sin((tilt * Math.PI) / 180), Math.cos((tilt * Math.PI) / 180)];
  const surface = new Surface();
  const point = (along: number, radius: number, turn: number): vec3 => {
    const [c, s] = [radius * Math.cos(turn), radius * Math.sin(turn)];
    if (axis === "x") return [x + along, y + c, z + s];
    const [over, up, back] = axis === "y" ? [s, along, c] : [c, s, along];
    return [x + over, y + up * raise + back * lean, z + back * raise - up * lean];
  };
  covers.forEach((cover, ring) => {
    const [a = [0, 0], b = [0, 0]] = [outline[ring], outline[ring + 1]];
    for (let side = 0; side < sides; side++) {
      const corners = [
        { of: a, next: 0 },
        { of: a, next: 1 },
        { of: b, next: 1 },
        { of: b, next: 0 },
      ].filter(({ of, next }) => of[1] > 0 || next === (of === a ? 0 : 1));
      const turnOf = (next: number) => ((side + next) * 2 * Math.PI) / sides;
      surface.face(
        corners.map(({ of: [along, radius], next }) => point(along, radius, turnOf(next))),
        corners.map(({ of, next }) => {
          if ("disc" in cover) return onDisc(cover, of[1], turnOf(next));
          const [left, top, right, bottom] = cover.strip;
          const down = ((side % cover.every) + next) / cover.every;
          return [of === a ? left : right, top + down * (bottom - top)];
        }),
      );
    }
  });
  return surface.finish();
}

function onDisc(
  { disc: [left, top, right, bottom], reach, half }: Disc,
  radius: number,
  turn: number,
): readonly [number, number] {
  const out = radius / reach / 2;
  const across = out * Math.sin(turn);
  return [
    (left + right) / 2 + (half ? -Math.abs(across) : across) * (right - left),
    (top + bottom) / 2 - out * Math.cos(turn) * (bottom - top),
  ];
}

/** Where a place is in the picture. */
const through = ({ field: [left, top, right, bottom], from, to }: Window, u: number, v: number) =>
  [
    left + ((u - from[0]) / (to[0] - from[0])) * (right - left),
    top + ((v - from[1]) / (to[1] - from[1])) * (bottom - top),
  ] as const;

export function beam({ x, width, profile, side, top, rest }: Beam): Shape {
  const surface = new Surface();
  const next = (i: number) => profile[(i + 1) % profile.length] as readonly [number, number];
  // Clockwise, with z to the right and y up.
  const area = profile.reduce((sum, [z, y], i) => sum + (next(i)[0] - z) * (next(i)[1] + y), 0);
  const round = area > 0 ? profile : [...profile].reverse();
  const at = (over: number, [z, y]: readonly [number, number]): vec3 => [x + over * width, y, z];
  const seen = round.map(([z, y]) => through(side, z, y));
  surface.face(
    round.map((spot) => at(0.5, spot)),
    seen,
  );
  surface.face(round.map((spot) => at(-0.5, spot)).reverse(), [...seen].reverse());
  round.forEach((a, i) => {
    const b = round[(i + 1) % round.length] as readonly [number, number];
    const corners: [vec3, vec3, vec3, vec3] = [at(0.5, b), at(0.5, a), at(-0.5, a), at(-0.5, b)];
    if ((b[0] - a[0]) / Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.7) surface.quad(corners, rest);
    else
      surface.face(
        corners,
        corners.map(([over, , z]) => through(top, z, over)),
      );
  });
  return surface.finish();
}

export function plate({ outline, thick, front, back, edge }: Plate): Shape {
  const surface = new Surface();
  const next = (i: number) => outline[(i + 1) % outline.length] as vec3;
  const area = outline.reduce((sum, [x, y], i) => sum + x * next(i)[1] - next(i)[0] * y, 0);
  // From ahead, x goes to the left.
  const round = area < 0 ? outline : [...outline].reverse();
  const behind = ([x, y, z]: vec3): vec3 => [x, y, z + thick];
  const last = [...round].reverse();
  surface.face(
    round,
    round.map(([x, y]) => through(front, x, y)),
  );
  surface.face(
    last.map(behind),
    last.map(([x, y]) => through(back, x, y)),
  );
  round.forEach((a, i) => {
    const b = round[(i + 1) % round.length] as vec3;
    surface.quad([b, a, behind(a), behind(b)], edge);
  });
  return surface.finish();
}

export function blades({
  at: [x, y, z],
  count,
  from,
  to,
  wide,
  thick,
  raised,
  ...b
}: Blades): Shape {
  const surface = new Surface();
  const near = to - (to - from) / 10;
  for (let i = 0; i < count; i++) {
    const turn = (i * 2 * Math.PI) / count;
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    /** How far out, on which edge, and above or below. */
    const point = (out: number, edge: number, side: number): vec3 => {
      const aside = (edge * wide) / 2;
      const up = (edge * raised) / 2 + (side * thick) / 2;
      return [x + out * c - aside * s, y + up, z + out * s + aside * c];
    };
    for (const [a, e, field] of [
      [from, near, b.field],
      [near, to, b.tip],
    ] as const) {
      surface.quad([point(a, -1, 1), point(a, 1, 1), point(e, 1, 1), point(e, -1, 1)], field);
      surface.quad([point(e, -1, -1), point(e, 1, -1), point(a, 1, -1), point(a, -1, -1)], field);
      surface.quad([point(a, 1, -1), point(e, 1, -1), point(e, 1, 1), point(a, 1, 1)], field);
      surface.quad([point(a, -1, 1), point(e, -1, 1), point(e, -1, -1), point(a, -1, -1)], field);
    }
    surface.quad([point(to, -1, -1), point(to, -1, 1), point(to, 1, 1), point(to, 1, -1)], b.tip);
  }
  return surface.finish();
}

export function rod({ from, to, radius, sides, field }: Rod): Shape {
  const surface = new Surface();
  const [start, end] = [new Vector3(...from), new Vector3(...to)];
  const way = end.clone().sub(start).normalize();
  // Any direction across it will do, and across itself there is none.
  const aside = Math.abs(way.z) > 0.999 ? new Vector3(0, 1, 0) : new Vector3(0, 0, 1);
  const over = aside.cross(way).normalize();
  const ring = (middle: Vector3) =>
    Array.from({ length: sides }, (_, i) =>
      over
        .clone()
        .applyAxisAngle(way, (i * 2 * Math.PI) / sides)
        .multiplyScalar(radius)
        .add(middle)
        .toArray(),
    );
  const [a, b] = [ring(start), ring(end)];
  for (let i = 0; i < sides; i++) {
    const next = (i + 1) % sides;
    surface.quad([a[i], a[next], b[next], b[i]] as [vec3, vec3, vec3, vec3], field);
  }
  const [left, top] = field;
  const plain = a.map((): [number, number] => [left, top]);
  surface.face([...a].reverse(), plain);
  surface.face(b, plain);
  return surface.finish();
}

export function picks(all: Picks): Shape {
  const { at, ahead: long, rows, each, radius, length, width, lean = 0, field } = all;
  const surface = new Surface();
  rows.forEach((row, r) => {
    for (let i = 0; i < each; i++) {
      // Those of one row are between those of the next.
      const turn = ((i + (r % 2) / 2) * 2 * Math.PI) / each;
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      /** Along the axis, out from it, and ahead in the direction of the turn. */
      const point = (along: number, out: number, ahead: number): vec3 => {
        const [x, y, z] = [row + along, out * c + ahead * s, out * s - ahead * c];
        return long ? [at[0] + z, at[1] + y, at[2] - x] : [at[0] + x, at[1] + y, at[2] + z];
      };
      const ring = (out: number, ahead: number, wide: number, deep: number, over = 0) =>
        [
          point(over - wide / 2, out, ahead - deep / 2),
          point(over + wide / 2, out, ahead - deep / 2),
          point(over + wide / 2, out, ahead + deep / 2),
          point(over - wide / 2, out, ahead + deep / 2),
        ] as const;
      const foot = ring(radius - 0.04, 0, width, length * 0.62);
      const far = radius + length * 0.6;
      const knee = ring(far, length * 0.2, width * 0.85, length * 0.45, lean * 0.35);
      const tip = point(lean, radius + length, length * 1.05);
      for (let k = 0; k < 4; k++) {
        const [a, b] = [k, (k + 1) % 4] as [0 | 1 | 2 | 3, 0 | 1 | 2 | 3];
        surface.quad([foot[a], foot[b], knee[b], knee[a]], field);
        const [left, top, right] = field;
        surface.face(
          [knee[a], knee[b], tip],
          [
            [left, top],
            [right, top],
            [(left + right) / 2, top],
          ],
        );
      }
    }
  });
  return surface.finish();
}

export function belt(b: Belt): { runs: Shape[]; frames: Shape[] } {
  const { x, width, rear, radius, around, along, thick } = b;
  const link = linkOf(b);
  const front = rear - along * link;
  const middle = radius + thick / 2;
  const [out, side] = [x + (Math.sign(x) * width) / 2, Math.sign(x)];
  const inner = x - (side * width) / 2;
  const places = (count: number, place: (k: number) => { y: number; z: number; turn: number }) =>
    Array.from({ length: count }, (_, k) => place(k));
  const end = (z: number, from: number) => (k: number) => {
    const turn = from + ((k + 0.5) * Math.PI) / around;
    return { y: middle - radius * Math.cos(turn), z: z + radius * Math.sin(turn), turn };
  };
  const runs = [
    places(along, (k) => ({ y: middle - radius, z: front + (k + 0.5) * link, turn: 0 })),
    places(around, end(rear, 0)),
    places(along, (k) => ({ y: middle + radius, z: rear - (k + 0.5) * link, turn: Math.PI })),
    places(around, end(front, Math.PI)),
  ].map((all) => {
    const surface = new Surface();
    for (const { y, z, turn } of all) {
      const [c, s] = [Math.cos(turn), Math.sin(turn)];
      /** Ahead in the direction it moves in, and out from the middle of the track. */
      const point = (across: number, ahead: number, away: number): vec3 => [
        across,
        y + ahead * s - away * c,
        z + ahead * c + away * s,
      ];
      const [half, deep] = [link * 0.46, thick / 2];
      const [low, high] = side > 0 ? [inner, out] : [out, inner];
      surface.quad(
        [
          point(low, -half, deep),
          point(high, -half, deep),
          point(high, half, deep),
          point(low, half, deep),
        ],
        b.field,
      );
      for (const way of [-1, 1]) {
        const [from, to] = way > 0 ? [low, high] : [high, low];
        surface.quad(
          [
            point(from, way * half, deep),
            point(to, way * half, deep),
            point(to, way * half, -deep),
            point(from, way * half, -deep),
          ],
          b.edge,
        );
      }
      const outer = [
        point(out, -half, -deep),
        point(out, half, -deep),
        point(out, half, deep),
        point(out, -half, deep),
      ] as [vec3, vec3, vec3, vec3];
      surface.quad(side > 0 ? outer : (outer.reverse() as typeof outer), b.edge);
    }
    return surface.finish();
  });
  const ends = { front, middle };
  const frames = [frameOf(b, { ...ends, at: out - side * 0.05, faces: side })];
  if (b.closed) frames.push(frameOf(b, { ...ends, at: inner + side * 0.05, faces: -side }));
  return { runs, frames };
}

/** A plate inside the links, with the picture of the wheels on it. */
function frameOf(
  { rear, radius, thick, frame: [left, top, right, bottom] }: Belt,
  { front, middle, at, faces }: { front: number; middle: number; at: number; faces: number },
): Shape {
  const surface = new Surface();
  const reach = radius + thick / 2;
  const corners = [front, rear].flatMap((z, end) =>
    Array.from({ length: 6 }, (_, k): vec3 => {
      const turn = (end ? 0 : Math.PI) + (k * Math.PI) / 5;
      return [at, middle - radius * Math.cos(turn), z + radius * Math.sin(turn)];
    }),
  );
  if (faces > 0) corners.reverse();
  const across = (z: number) => (z - (front - reach)) / (rear - front + 2 * reach);
  surface.face(
    corners,
    corners.map(([, y, z]) => [
      left + across(z) * (right - left),
      bottom - (y / (2 * middle)) * (bottom - top),
    ]),
  );
  return surface.finish();
}
