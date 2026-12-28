/**
 * Simple shapes for the buildings of the mining guild that would be too thin or
 * too plain for a generated model: beams, ropes, wheels and foundations. They
 * take their surface from even places in the picture that all of it shares.
 */

import * as THREE from "three";
import type { Corner } from "./mesh-cut.ts";

export type Point = readonly [x: number, y: number, z: number];

/** A part of the picture, in pixels. */
interface Patch {
  left: number;
  top: number;
  width: number;
  height: number;
}
const PICTURE = { width: 2048, height: 2560 };
const patch = (left: number, top: number, right: number, bottom: number): Patch => {
  return { left, top, width: right - left, height: bottom - top };
};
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
      (from.left + u * from.width) / PICTURE.width,
      (from.top + v * from.height) / PICTURE.height,
    );
    return { at, normal, uv, shade };
  });
  return [0, 1, 2, 0, 2, 3].map((i) => corners[i] as Corner);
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
