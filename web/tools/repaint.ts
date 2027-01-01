/**
 * Makes a detailed model simple without its picture. Its texture is cut into
 * thousands of islands, and with fewer triangles the colours of one run into the
 * next. So only the shape is made simpler. It is laid out flat anew, and each
 * pixel of the new picture gets the colour of the nearest place on the old model.
 */

import type { vec3 } from "@gltf-transform/core";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import type { Part } from "./model-parts.ts";
import { eachPixel, type Spot2 } from "./pixels.ts";

/** Triangles lie flat together while they face within this of each other. */
const FLAT = Math.cos((50 * Math.PI) / 180);
/** Pixels between two pieces, which repeat the edge. The picture is made smaller in the distance. */
const GAP = 3;
/** Colours come only from what faces about the same way. */
const SAME_WAY = 0.2;
/** How much a change of colour counts when triangles are taken away, compared to the shape. */
const COLOURS = 0.35;
/** Each pixel is the middle of so many by so many. */
const FINER = 2;

const minus = (a: vec3, b: vec3): vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: vec3, b: vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: vec3, b: vec3): vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: vec3): vec3 => {
  const length = Math.hypot(...a) || 1;
  return [a[0] / length, a[1] / length, a[2] / length];
};

/** What is further to a side than this keeps about so many times as many triangles. */
export interface Finer {
  beyond: number;
  times: number;
}

/** `side` is that of the picture which comes out. */
export async function repainted(
  from: Part,
  most: number,
  side: number,
  finer?: Finer,
): Promise<Part> {
  const { data, info } = await sharp(from.picture)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const colour = (u: number, v: number): vec3 => {
    const x = Math.min(info.width - 1, Math.max(0, Math.floor(u * info.width)));
    const y = Math.min(info.height - 1, Math.max(0, Math.floor(v * info.height)));
    const i = (y * info.width + x) * 3;
    return [data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0];
  };
  const { position, index } = simpler(from, most, colour, finer);
  const at = (i: number): vec3 => [
    position[i * 3] ?? 0,
    position[i * 3 + 1] ?? 0,
    position[i * 3 + 2] ?? 0,
  ];
  const triangles = Array.from({ length: index.length / 3 }, (_, t) => {
    const corners = [0, 1, 2].map((k) => at(index[t * 3 + k] ?? 0)) as [vec3, vec3, vec3];
    const across = cross(minus(corners[1], corners[0]), minus(corners[2], corners[0]));
    return { corners, across, facing: unit(across) };
  });
  const pieces = laidFlat(index, triangles).map((all) => flat(all, triangles));
  const { pixels, places } = packed(pieces, side);
  const nearest = surface(from);
  const picture = Buffer.alloc(side * side * 3, 0x55);
  const uvs = new Float32Array(index.length * 2);
  const depth = new Float32Array(side * side).fill(Number.POSITIVE_INFINITY);
  for (const [i, piece] of pieces.entries()) {
    const place = places[i] ?? { left: 0, top: 0 };
    for (const { triangle, spots } of piece.all) {
      const own = spots.map(([x, y]) => [place.left + x * pixels, place.top + y * pixels] as const);
      own.forEach(([x, y], k) => {
        uvs.set([x / side, y / side], (triangle * 3 + k) * 2);
      });
      const { corners, facing } = triangles[triangle] as (typeof triangles)[number];
      const add = ([a, b, c]: vec3, into: number[]) => {
        const point = [0, 1, 2].map(
          (k) => (corners[0][k] ?? 0) * a + (corners[1][k] ?? 0) * b + (corners[2][k] ?? 0) * c,
        ) as vec3;
        const [u, v] = nearest(point, facing);
        const found = colour(u, v);
        for (let k = 0; k < 3; k++) into[k] = (into[k] ?? 0) + (found[k] ?? 0);
      };
      paint(own, side, depth, add, picture);
    }
  }
  const jpeg = await sharp(picture, { raw: { width: side, height: side, channels: 3 } })
    .png()
    .toBuffer();
  return {
    position: Float32Array.from(triangles.flatMap(({ corners }) => corners.flat())),
    uvs,
    index: Uint32Array.from({ length: index.length }, (_, i) => i),
    picture: new Uint8Array(jpeg),
  };
}

/** The shape alone, with each point once and its colour, so that borders of colours stay. */
function simpler(
  { position, uvs, index }: Part,
  most: number,
  colour: (u: number, v: number) => vec3,
  finer?: Finer,
) {
  const known = new Map<string, number>();
  const points: number[] = [];
  const colours: number[] = [];
  const joined = Uint32Array.from(index, (i) => {
    const own = position.subarray(i * 3, i * 3 + 3);
    const key = own.join();
    const before = known.get(key);
    if (before !== undefined) return before;
    points.push(...own);
    colours.push(...colour(uvs[i * 2] ?? 0, uvs[i * 2 + 1] ?? 0).map((c) => c / 255));
    known.set(key, known.size);
    return known.size - 1;
  });
  const [small] = MeshoptSimplifier.simplifyWithAttributes(
    joined,
    finer ? enlarged(points, finer) : Float32Array.from(points),
    3,
    Float32Array.from(colours),
    3,
    [COLOURS, COLOURS, COLOURS],
    null,
    most * 3,
    1,
    ["Prune"],
  );
  return { position: Float32Array.from(points), index: small };
}

/** The hands of a body as if they were larger, from the wrists on. Small things lose their triangles first. */
function enlarged(points: readonly number[], { beyond, times }: Finer): Float32Array {
  const all = Float32Array.from(points);
  for (const side of [-1, 1]) {
    const own = [...points.keys()].filter((i) => i % 3 === 0 && (points[i] ?? 0) * side > beyond);
    const middle = [0, 1, 2].map(
      (k) => own.reduce((sum, i) => sum + (points[i + k] ?? 0), 0) / own.length,
    );
    middle[0] = side * beyond;
    for (const i of own) {
      const out = (points[i] ?? 0) * side - beyond;
      const larger = 1 + (Math.sqrt(times) - 1) * Math.min(1, out / 0.05);
      for (const [k, m] of middle.entries()) all[i + k] = m + ((points[i + k] ?? 0) - m) * larger;
    }
  }
  return all;
}

interface Triangle {
  corners: [vec3, vec3, vec3];
  across: vec3;
  facing: vec3;
}

/** Groups of neighbours that face about the same way, the largest triangles first. */
function laidFlat(index: Uint32Array, triangles: readonly Triangle[]): number[][] {
  const edges = new Map<string, number[]>();
  const sides = (t: number) =>
    [0, 1, 2].map((k) => {
      const [a = 0, b = 0] = [index[t * 3 + k], index[t * 3 + ((k + 1) % 3)]];
      return a < b ? `${a} ${b}` : `${b} ${a}`;
    });
  for (const t of triangles.keys()) {
    for (const edge of sides(t)) edges.set(edge, [...(edges.get(edge) ?? []), t]);
  }
  const size = (t: number) => Math.hypot(...(triangles[t]?.across ?? [0, 0, 0]));
  const free = new Set([...triangles.keys()].sort((a, b) => size(b) - size(a)));
  const groups: number[][] = [];
  for (const first of free) {
    free.delete(first);
    const group = [first];
    let sum = triangles[first]?.across ?? [0, 0, 0];
    for (let i = 0; i < group.length; i++) {
      const next = sides(group[i] ?? 0).flatMap((edge) => edges.get(edge) ?? []);
      for (const t of next) {
        const { facing, across } = triangles[t] as Triangle;
        const way = unit(sum);
        if (!free.has(t) || dot(facing, way) < FLAT) continue;
        free.delete(t);
        group.push(t);
        sum = [sum[0] + across[0], sum[1] + across[1], sum[2] + across[2]];
      }
    }
    groups.push(group);
  }
  return groups;
}

type Flat = {
  all: { triangle: number; spots: [number, number][] }[];
  width: number;
  height: number;
};

/** Seen from the side that a group faces, turned so that it takes the least room. */
function flat(group: readonly number[], triangles: readonly Triangle[]): Flat {
  const sum: vec3 = [0, 0, 0];
  for (const t of group) {
    for (let k = 0; k < 3; k++) sum[k] = (sum[k] ?? 0) + (triangles[t]?.across[k] ?? 0);
  }
  const way = unit(sum);
  const right = unit(cross(Math.abs(way[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], way));
  const up = cross(way, right);
  const seen = group.flatMap((t) =>
    (triangles[t]?.corners ?? []).map((c) => [dot(c, right), dot(c, up)] as const),
  );
  let best: { turn: number; room: number } | undefined;
  for (let turn = 0; turn < 90; turn += 5) {
    const { width, height } = box(seen, turn);
    if (!best || width * height < best.room) best = { turn, room: width * height };
  }
  let turn = best?.turn ?? 0;
  if (box(seen, turn).height > box(seen, turn).width) turn += 90;
  const { left, top, width, height } = box(seen, turn);
  const all = group.map((triangle, i) => ({
    triangle,
    spots: seen.slice(i * 3, i * 3 + 3).map((spot) => {
      const [x, y] = turned(spot, turn);
      return [x - left, y - top] as [number, number];
    }),
  }));
  return { all, width, height };
}

function turned([x, y]: readonly [number, number], degrees: number): [number, number] {
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  return [x * cos - y * sin, x * sin + y * cos];
}

function box(spots: readonly (readonly [number, number])[], degrees: number) {
  const all = spots.map((spot) => turned(spot, degrees));
  const [xs, ys] = [all.map(([x]) => x), all.map(([, y]) => y)];
  const [left, top] = [Math.min(...xs), Math.min(...ys)];
  return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
}

/** Puts the pieces next to each other in rows, as large as they all fit. */
function packed(pieces: readonly Flat[], side: number) {
  const order = [...pieces.keys()].sort(
    (a, b) => (pieces[b]?.height ?? 0) - (pieces[a]?.height ?? 0),
  );
  const tried = (pixels: number) => {
    const places: { left: number; top: number }[] = [];
    let [left, top, row] = [GAP, GAP, 0];
    for (const i of order) {
      const { width, height } = pieces[i] as Flat;
      const [w, h] = [Math.ceil(width * pixels) + GAP * 2, Math.ceil(height * pixels) + GAP * 2];
      if (left + w > side) [left, top, row] = [GAP, top + row, 0];
      if (left + w > side || top + h > side) return undefined;
      places[i] = { left, top };
      left += w;
      row = Math.max(row, h);
    }
    return places;
  };
  let [low, high] = [0, side * 4];
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    if (tried(middle)) low = middle;
    else high = middle;
  }
  const places = tried(low);
  if (!places) throw new Error(`${pieces.length} pieces do not fit into ${side} pixels`);
  return { pixels: low, places };
}

/** Colours the pixels of a triangle, and those around it that nothing else is nearer to. */
function paint(
  corners: readonly Spot2[],
  side: number,
  depth: Float32Array,
  add: (weights: vec3, into: number[]) => void,
  picture: Buffer,
): void {
  eachPixel(corners, [side, side], GAP, (x, y, near) => {
    const { off } = near(x + 0.5, y + 0.5);
    if (off > GAP || off >= (depth[y * side + x] ?? 0)) return;
    depth[y * side + x] = off;
    const sum = [0, 0, 0];
    for (let i = 0; i < FINER * FINER; i++) {
      const [dx, dy] = [((i % FINER) + 0.5) / FINER, (Math.floor(i / FINER) + 0.5) / FINER];
      add(near(x + dx, y + dy).weights, sum);
    }
    picture.set(
      sum.map((s) => Math.round(s / (FINER * FINER))),
      (y * side + x) * 3,
    );
  });
}

/** Finds the place in the old picture that belongs to a point, out of the triangles around it. */
function surface({ position, uvs, index }: Part) {
  const at = (i: number): vec3 => [
    position[i * 3] ?? 0,
    position[i * 3 + 1] ?? 0,
    position[i * 3 + 2] ?? 0,
  ];
  const triangles = Array.from({ length: index.length / 3 }, (_, t) => {
    const [a, b, c] = [0, 1, 2].map((k) => at(index[t * 3 + k] ?? 0)) as [vec3, vec3, vec3];
    return { corners: [a, b, c] as const, across: cross(minus(b, a), minus(c, a)) };
  });
  /** A ball around each triangle: its middle and its radius. */
  const balls = Float64Array.from(
    triangles.flatMap(({ corners: [a, b, c] }) => {
      const middle = [0, 1, 2].map((k) => ((a[k] ?? 0) + (b[k] ?? 0) + (c[k] ?? 0)) / 3) as vec3;
      return [...middle, Math.max(...[a, b, c].map((d) => Math.hypot(...minus(d, middle))))];
    }),
  );
  const facing = triangles.map(({ across }) => unit(across));
  const area = triangles.reduce((sum, { across }) => sum + Math.hypot(...across) / 2, 0);
  /** So that there are only a few triangles in each. */
  const cell = 3 * Math.sqrt(area / triangles.length);
  const cells = new Map<number, number[]>();
  const keyOf = (x: number, y: number, z: number) => ((x + 4e3) * 1e4 + y + 4e3) * 1e4 + z + 4e3;
  for (const [t, { corners }] of triangles.entries()) {
    const [low, high] = [Math.min, Math.max].map((pick) =>
      [0, 1, 2].map((k) => Math.floor(pick(...corners.map((c) => c[k] ?? 0)) / cell)),
    ) as [number[], number[]];
    for (let x = low[0] ?? 0; x <= (high[0] ?? 0); x++) {
      for (let y = low[1] ?? 0; y <= (high[1] ?? 0); y++) {
        for (let z = low[2] ?? 0; z <= (high[2] ?? 0); z++) {
          const key = keyOf(x, y, z);
          const found = cells.get(key);
          if (found) found.push(t);
          else cells.set(key, [t]);
        }
      }
    }
  }
  /** How far a cell is from a point at least, squared. */
  const apart = (point: vec3, middle: vec3, to: vec3): number => {
    let sum = 0;
    for (let k = 0; k < 3; k++) {
      const [p, m, by] = [point[k] ?? 0, middle[k] ?? 0, to[k] ?? 0];
      if (by === 0) continue;
      const off = by > 0 ? (m + by) * cell - p : p - (m + by + 1) * cell;
      // A little less, as numbers are rounded.
      sum += off * off * 0.999999;
    }
    return sum;
  };
  return (point: vec3, way: vec3): [number, number] => {
    const middle = point.map((p) => Math.floor(p / cell)) as vec3;
    let best = { off: Number.POSITIVE_INFINITY, t: 0, weights: [1, 0, 0] as vec3 };
    for (let ring = 0; ring <= 8; ring++) {
      // Whatever is in the rings that follow is further away than this.
      if (best.off < ((ring - 1) * cell) ** 2) break;
      for (let x = -ring; x <= ring; x++) {
        for (let y = -ring; y <= ring; y++) {
          const edge = Math.max(Math.abs(x), Math.abs(y)) === ring;
          for (let z = -ring; z <= ring; z += edge || ring === 0 ? 1 : ring * 2) {
            if (apart(point, middle, [x, y, z]) > best.off) continue;
            const key = keyOf(middle[0] + x, middle[1] + y, middle[2] + z);
            for (const t of cells.get(key) ?? []) {
              const triangle = triangles[t];
              if (!triangle || dot(facing[t] ?? way, way) < SAME_WAY) continue;
              // Not even the nearest side of its ball is nearer than what was found.
              const [dx, dy, dz] = [
                point[0] - (balls[t * 4] ?? 0),
                point[1] - (balls[t * 4 + 1] ?? 0),
                point[2] - (balls[t * 4 + 2] ?? 0),
              ];
              const reach = Math.sqrt(best.off) + (balls[t * 4 + 3] ?? 0);
              if (dx * dx + dy * dy + dz * dz > reach * reach * 1.000001) continue;
              const { weights, off } = closest(point, triangle.corners);
              if (off < best.off) best = { off, t, weights };
            }
          }
        }
      }
    }
    const spot = (axis: 0 | 1) =>
      best.weights.reduce(
        (sum, w, k) => sum + w * (uvs[(index[best.t * 3 + k] ?? 0) * 2 + axis] ?? 0),
        0,
      );
    return [spot(0), spot(1)];
  };
}

/** The place on a triangle that is nearest to a point, after Ericson, Real-Time Collision Detection. */
function closest(p: vec3, [a, b, c]: readonly [vec3, vec3, vec3]): { weights: vec3; off: number } {
  const done = (u: number, v: number, w: number) => {
    const off = minus(
      p,
      [0, 1, 2].map((k) => (a[k] ?? 0) * u + (b[k] ?? 0) * v + (c[k] ?? 0) * w) as vec3,
    );
    return { weights: [u, v, w] as vec3, off: dot(off, off) };
  };
  const [ab, ac, ap] = [minus(b, a), minus(c, a), minus(p, a)];
  const [d1, d2] = [dot(ab, ap), dot(ac, ap)];
  if (d1 <= 0 && d2 <= 0) return done(1, 0, 0);
  const bp = minus(p, b);
  const [d3, d4] = [dot(ab, bp), dot(ac, bp)];
  if (d3 >= 0 && d4 <= d3) return done(0, 1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return done(1 - d1 / (d1 - d3), d1 / (d1 - d3), 0);
  const cp = minus(p, c);
  const [d5, d6] = [dot(ab, cp), dot(ac, cp)];
  if (d6 >= 0 && d5 <= d6) return done(0, 0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return done(1 - d2 / (d2 - d6), 0, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return done(0, 1 - w, w);
  }
  const sum = va + vb + vc;
  return done(va / sum, vb / sum, vc / sum);
}
