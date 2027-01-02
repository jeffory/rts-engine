/**
 * Simple shapes for buildings in parts that would be too thin or too plain for a
 * generated model: beams, ropes, wheels and foundations. They take their surface
 * from even places in the picture that all of the building shares.
 */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";
import type { Corner } from "./mesh-cut.ts";

export type Point = readonly [x: number, y: number, z: number];

/** A part of a picture, in pixels, and how large all of that is. */
export interface Patch {
  left: number;
  top: number;
  width: number;
  height: number;
  of: Picture;
}
interface Picture {
  width: number;
  height: number;
}
/** Names a part of some picture by its edges. */
export const patchesOf =
  (of: Picture) =>
  (left: number, top: number, right: number, bottom: number): Patch => {
    return { left, top, width: right - left, height: bottom - top, of };
  };
/** That of the mining guild. */
const patch = patchesOf({ width: 2048, height: 3584 });
export const STEEL = patch(520, 560, 572, 700);
/** That of the tower, which is darker. */
export const IRON = patch(230, 2326, 290, 2398);
export const FLOOR = patch(450, 1205, 620, 1275);
export const CONCRETE = patch(1822, 2185, 1905, 2245);
export const OCHRE = patch(520, 260, 600, 370);
/** That of the crane. */
export const YELLOW = patch(660, 2395, 760, 2428);
export const RUST = patch(260, 1760, 470, 1980);
export const LAMP = patch(1374, 1246, 1396, 1262);
/** One wall of the hopper, one of the ore cart, and ore from above. */
export const HOPPER = patch(1025, 3073, 1535, 3583);
export const CART = patch(1538, 3074, 2046, 3582);
export const ORE = patch(1028, 2564, 2044, 3068);

/** So many metres are as wide as a patch. */
const PATCH_M = 3;

/** Four corners, seen from outside against the clock. */
export function quad(four: readonly Point[], from: Patch, shade = 1): Corner[] {
  const at = four.map((point) => new THREE.Vector3(...point));
  const [a, b, , d] = at as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const [across, down] = [b.clone().sub(a), d.clone().sub(a)];
  const normal = across.clone().cross(down).normalize();
  const [wide, high] = [across, down].map((side) => Math.min(1, side.length() / PATCH_M));
  const corners = at.map((at, i): Corner => {
    const [u, v] = [i === 1 || i === 2 ? (wide ?? 0) : 0, i > 1 ? (high ?? 0) : 0];
    const uv = new THREE.Vector2(
      (from.left + u * from.width) / from.of.width,
      (from.top + v * from.height) / from.of.height,
    );
    return { at, normal, uv, shade };
  });
  return [0, 1, 2, 0, 2, 3].map((i) => corners[i] as Corner);
}

/**
 * Flat, with its corners against the clock from the lower left one. It shows the
 * picture upright, which is so many metres wide and high. The middle of its
 * lower edge is the middle of the picture, so many metres above the end of that.
 */
export function panel(
  points: readonly Point[],
  from: Patch,
  [wide, high]: readonly [number, number],
  { above = 0, shade = 1 } = {},
): Corner[] {
  const at = points.map((point) => new THREE.Vector3(...point));
  const [a, b, , last] = [at[0], at[1], at[2], at.at(-1)];
  if (!a || !b || !last) return [];
  const across = b.clone().sub(a).normalize();
  const normal = across.clone().cross(last.clone().sub(a)).normalize();
  const up = normal.clone().cross(across);
  const middle = a.clone().lerp(b, 0.5);
  const corners = at.map((at): Corner => {
    const off = at.clone().sub(middle);
    const u = THREE.MathUtils.clamp(0.5 + off.dot(across) / wide, 0, 1);
    const v = THREE.MathUtils.clamp(1 - (above + off.dot(up)) / high, 0, 1);
    const uv = new THREE.Vector2(
      (from.left + u * from.width) / from.of.width,
      (from.top + v * from.height) / from.of.height,
    );
    return { at, normal, uv, shade };
  });
  return corners
    .slice(2)
    .flatMap((corner, i) => [corners[0], corners[i + 1], corner] as [Corner, Corner, Corner]);
}

/** From the corners of its floor to those of its top, which may be smaller. One does not see the floor. */
export function block(
  [wide, high, deep]: Point,
  [x, y, z]: Point,
  from: Patch,
  { narrows = 0, shade = 1, open = false } = {},
): Corner[] {
  const ring = (y: number, less: number): Point[] => {
    const [w, d] = [wide / 2 - less, deep / 2 - less];
    return [
      [x - w, y, z + d],
      [x + w, y, z + d],
      [x + w, y, z - d],
      [x - w, y, z - d],
    ];
  };
  const [low, top] = [ring(y, 0), ring(y + high, narrows)];
  const sides = [0, 1, 2, 3].flatMap((i) => {
    const next = (i + 1) % 4;
    return quad([low[i], low[next], top[next], top[i]] as Point[], from, shade);
  });
  return open ? sides : [...sides, ...quad(top, from, shade)];
}

/** Level, and laid with plates that are not all equally light. */
export function floor(
  [wide, deep]: readonly [number, number],
  y: number,
  [across, along]: readonly [number, number],
  from: Patch,
): Corner[] {
  const [w, d] = [wide / across, deep / along];
  return Array.from({ length: across * along }, (_, n) => {
    const [x, z] = [(n % across) * w - wide / 2, Math.floor(n / across) * d - deep / 2];
    const plate: Point[] = [
      [x, y, z + d],
      [x + w, y, z + d],
      [x + w, y, z],
      [x, y, z],
    ];
    return quad(plate, from, 0.82 + 0.05 * ((n * 7) % 5));
  }).flat();
}

/** Level and round. */
export function disc([x, y, z]: Point, radius: number, from: Patch, shade: number): Corner[] {
  const at = (i: number): Point => {
    const angle = (Math.PI * i) / 6;
    return [x + radius * Math.cos(angle), y, z - radius * Math.sin(angle)];
  };
  return [0, 2, 4, 6, 8, 10].flatMap((i) =>
    quad([[x, y, z], at(i), at(i + 1), at(i + 2)], from, shade),
  );
}

const UP = new THREE.Vector3(0, 1, 0);

/** A beam or a rope between two points. */
export function rod(
  from: Point,
  to: Point,
  [wide, deep]: readonly [number, number],
  surface: Patch,
  { sides = 4, shade = 1 } = {},
): Corner[] {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const way = b.clone().sub(a).normalize();
  // As level as it can be.
  const across = Math.abs(way.y) > 0.98 ? new THREE.Vector3(1, 0, 0) : way.clone().cross(UP);
  across.normalize();
  const other = across.clone().cross(way);
  const spoke = (i: number, end: THREE.Vector3): Point => {
    const angle = (2 * Math.PI * (i + 0.5)) / sides;
    const reach = 0.5 / Math.cos(Math.PI / sides);
    const at = end
      .clone()
      .addScaledVector(across, wide * reach * Math.cos(angle))
      .addScaledVector(other, deep * reach * Math.sin(angle));
    return [at.x, at.y, at.z];
  };
  return Array.from({ length: sides }, (_, i) =>
    quad([spoke(i, a), spoke(i, b), spoke(i + 1, b), spoke(i + 1, a)], surface, shade),
  ).flat();
}

const [SEGMENTS, SPOKES] = [16, 8];

/** A wheel that a rope runs over, upright. Its axle goes along z. */
export function wheel([x, y, z]: Point, radius: number, wide = 0.16): Corner[] {
  const rim: Corner[] = [];
  const at = (i: number, out: number, side: number): Point => {
    const angle = (2 * Math.PI * i) / SEGMENTS;
    return [x + out * Math.cos(angle), y + out * Math.sin(angle), z + (side * wide) / 2];
  };
  const inner = radius - 0.2;
  for (let i = 0; i < SEGMENTS; i++) {
    rim.push(
      ...quad(
        [at(i, radius, 1), at(i, radius, -1), at(i + 1, radius, -1), at(i + 1, radius, 1)],
        RUST,
        2.6,
      ),
      ...quad(
        [at(i, inner, 1), at(i, radius, 1), at(i + 1, radius, 1), at(i + 1, inner, 1)],
        STEEL,
        0.8,
      ),
      ...quad(
        [at(i, radius, -1), at(i, inner, -1), at(i + 1, inner, -1), at(i + 1, radius, -1)],
        STEEL,
        0.8,
      ),
    );
  }
  const spokes = Array.from({ length: SPOKES }, (_, i) => {
    const angle = (2 * Math.PI * (i + 0.3)) / SPOKES;
    const end: Point = [x + inner * Math.cos(angle), y + inner * Math.sin(angle), z];
    return rod([x, y, z], end, [0.07, 0.07], STEEL, { sides: 3, shade: 0.7 });
  }).flat();
  const hub = rod([x, y, z - 0.22], [x, y, z + 0.22], [0.36, 0.36], STEEL, {
    sides: 6,
    shade: 0.6,
  });
  return [...rim, ...spokes, ...hub];
}

/** The corners of a die with twenty sides, and the sides. */
const DIE = new THREE.IcosahedronGeometry(1, 0).getAttribute("position");

/** The middles of large stones in that picture, as shares of its height. */
const STONES = [
  ...([
    [0.28, 0.33],
    [0.8, 0.37],
    [0.93, 0.61],
    [1.1, 0.32],
    [1.71, 0.51],
    [1.36, 0.08],
  ] as const),
  ...([
    [1.92, 0.64],
    [1.16, 0.12],
    [1.62, 0.25],
    [0.54, 0.76],
    [1.74, 0.94],
    [0.57, 0.04],
  ] as const),
];

/** A lump of ore, so many metres to its corners. Each `like` gives another one. */
export function rock([x, y, z]: Point, radius: number, like: number): Corner[] {
  // Longer one way than another, or it would look like a die.
  const long = new THREE.Vector3(...[80, 81, 82].map((axis) => 0.7 + 0.6 * hash(axis, like)));
  const turned = new THREE.Euler(3 * hash(83, like), 3 * hash(84, like), 0);
  const at = Array.from({ length: DIE.count }, (_, i) => {
    const point = new THREE.Vector3().fromBufferAttribute(DIE, i);
    // The same for all sides that meet there.
    const place = Math.round(5 * point.x + 23 * point.y + 71 * point.z);
    point.multiplyScalar(radius * (0.66 + 0.6 * hash(place, like)));
    return point.multiply(long).applyEuler(turned);
  });
  const corners: Corner[] = [];
  for (let t = 0; t < at.length; t += 3) {
    const three = at.slice(t, t + 3) as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
    const [a, b, c] = three;
    const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
    // One side shows a bit of one stone. The gaps between them would look like leaves.
    const [u, v] = STONES[Math.floor(STONES.length * hash(t, like))] ?? [0.28, 0.33];
    for (const [i, point] of three.entries()) {
      const angle = (2 * Math.PI * i) / 3 + 6 * hash(t, like + 50);
      const uv = new THREE.Vector2(
        (ORE.left + Math.max(0, u + 0.045 * Math.cos(angle)) * ORE.height) / ORE.of.width,
        (ORE.top + Math.max(0, v + 0.045 * Math.sin(angle)) * ORE.height) / ORE.of.height,
      );
      corners.push({ at: point.clone().add(new THREE.Vector3(x, y, z)), normal, uv, shade: 1.1 });
    }
  }
  return corners;
}

const [RIM_PIECES, ARMS] = [20, 10];

/** Heavy and upright, with thick arms. Its axle goes along z. */
export function flywheel([x, y, z]: Point, radius: number, wide: number): Corner[] {
  const at = (i: number, out: number, along: number): Point => {
    const angle = (2 * Math.PI * i) / RIM_PIECES;
    return [x + out * Math.cos(angle), y + out * Math.sin(angle), z + along];
  };
  const half = wide / 2;
  const inner = radius - 0.3;
  /** Seen from the side: how far out, and how far along the axle. */
  const outline: readonly (readonly [number, number])[] = [
    ...([
      [inner, half - 0.06],
      [radius - 0.06, half],
      [radius, half - 0.08],
    ] as const),
    ...([
      [radius, 0.08 - half],
      [radius - 0.06, -half],
      [inner, 0.06 - half],
    ] as const),
  ];
  const shades = [0.95, 1.2, 0.8, 1.2, 0.95, 0.45];
  const rim = Array.from({ length: RIM_PIECES }, (_, i) =>
    outline.flatMap(([out, along], k) => {
      const [nextOut, nextAlong] = outline[(k + 1) % outline.length] ?? [0, 0];
      const four = [
        at(i, out, along),
        at(i, nextOut, nextAlong),
        at(i + 1, nextOut, nextAlong),
        at(i + 1, out, along),
      ];
      return quad(four, OCHRE, (shades[k] ?? 1) * 0.72);
    }),
  ).flat();
  const arms = Array.from({ length: ARMS }, (_, i) => {
    const angle = (2 * Math.PI * (i + 0.5)) / ARMS;
    const end = (out: number): Point => [x + out * Math.cos(angle), y + out * Math.sin(angle), z];
    return rod(end(0.2), end(inner + 0.04), [0.2, 0.14], OCHRE, { shade: 0.62 });
  }).flat();
  const hub = [
    [0.44, 0.5 * wide + 0.02, 0.6],
    [0.24, 0.5 * wide + 0.24, 0.85],
  ].flatMap(([out = 0, along = 0, shade = 1]) => [
    ...rod([x, y, z - along], [x, y, z + along], [2 * out, 2 * out], OCHRE, { sides: 8, shade }),
    ...[1, -1].flatMap((side) => {
      const points = Array.from({ length: 8 }, (_, i): Point => {
        const angle = (side * 2 * Math.PI * (i + 0.5)) / 8;
        const reach = out / Math.cos(Math.PI / 8);
        return [x + reach * Math.cos(angle), y + reach * Math.sin(angle), z + side * along];
      });
      return panel(points, OCHRE, [3, 3], { above: 1, shade: shade * 1.2 });
    }),
  ]);
  return [...rim, ...arms, ...hub];
}

/** Ore poured out onto a square, with its large lumps on top. */
export function heapOfOre([x, y, z]: Point, wide: number, high: number, lumps: number): Corner[] {
  const across = 5;
  const at = (i: number, k: number): Point => {
    const [a, b] = [(2 * i) / across - 1, (2 * k) / across - 1];
    const edge = Math.max(Math.abs(a), Math.abs(b));
    const rough = edge === 1 ? 0 : 0.16 * (hash(i, 90 + k) - 0.5);
    return [
      x + (wide / 2) * a,
      y + high * ((1 - edge ** 2) * (1 - 0.3 * Math.min(Math.abs(a), Math.abs(b))) + rough),
      z + (wide / 2) * b,
    ];
  };
  const corners: Corner[] = [];
  for (let i = 0; i < across; i++) {
    for (let k = 0; k < across; k++) {
      const four = [at(i, k + 1), at(i + 1, k + 1), at(i + 1, k), at(i, k)];
      // The square is as wide as the picture is high.
      const from = { ...ORE, width: ORE.width / 2, left: ORE.left + (i % 2) * (ORE.width / 2) };
      const middle: Point = [(four[0]?.[0] ?? 0) - x, 0, (four[0]?.[2] ?? 0) - z];
      corners.push(...panel(four, from, [wide / 2, wide / 2], { above: Math.abs(middle[2]) / 4 }));
    }
  }
  for (let i = 0; i < lumps; i++) {
    // Sunflowers place their seeds like that.
    const out = 0.43 * wide * Math.sqrt((i + 0.4) / lumps);
    const angle = 2.4 * i;
    const lies = high * (1 - (out / (0.5 * wide)) ** 2);
    const [dx, dz] = [out * Math.cos(angle), out * Math.sin(angle)];
    const size = wide * (0.055 + 0.055 * hash(i, 95));
    corners.push(...rock([x + dx, y + lies, z + dz], size, i));
  }
  return corners;
}
