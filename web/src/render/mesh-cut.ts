/** Cuts surfaces in two along a plane, evenly or so that it looks broken. */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";

/** A corner of a triangle. */
export interface Corner {
  at: THREE.Vector3;
  normal: THREE.Vector3;
  uv: THREE.Vector2;
  /** How light it is. */
  shade: number;
}

export type Axis = "x" | "y" | "z";

export interface Halves {
  below: Corner[];
  above: Corner[];
  /** Where they were joined, always seen the same way round. */
  edge: [Corner, Corner][];
}

/** The corners of all its triangles, one after the other. */
export function cornersOf(shape: THREE.BufferGeometry): Corner[] {
  const [at, facing, corners] = [
    shape.getAttribute("position"),
    shape.getAttribute("normal"),
    shape.getAttribute("uv"),
  ];
  const shade = shape.getAttribute("shade");
  const all = Array.from({ length: at.count }, (_, i): Corner => {
    return {
      at: new THREE.Vector3().fromBufferAttribute(at, i),
      normal: new THREE.Vector3().fromBufferAttribute(facing, i),
      uv: new THREE.Vector2(corners.getX(i), corners.getY(i)),
      shade: shade?.getX(i) ?? 1,
    };
  });
  return Array.from(shape.getIndex()?.array ?? [], (i) => all[i] as Corner);
}

/** Those with less than `place` along the axis, and the others. The cut goes up and down by `jagged`. */
export function cutAt(corners: readonly Corner[], axis: Axis, place: number, jagged = 0): Halves {
  const [below, above] = [[] as Corner[], [] as Corner[]];
  const edge: [Corner, Corner][] = [];
  for (let t = 0; t < corners.length; t += 3) {
    const three = corners.slice(t, t + 3);
    const lower = three.filter(({ at }) => at[axis] <= place).length;
    if (lower === 0 || lower === 3) {
      (lower ? below : above).push(...three);
      continue;
    }
    // Turned so that the one that is alone on its side comes first.
    const alone = three.findIndex(({ at }) => at[axis] <= place === (lower === 1));
    const [a, b, c] = [0, 1, 2].map((k) => three[(alone + k) % 3]) as [Corner, Corner, Corner];
    const [ab, ac] = [between(a, b, axis, place, jagged), between(a, c, axis, place, jagged)];
    const [own, other] = lower === 1 ? [below, above] : [above, below];
    own.push(a, ab, ac);
    other.push(ab, b, c, ab, c, ac);
    edge.push(lower === 1 ? [ac, ab] : [ab, ac]);
  }
  return { below, above, edge };
}

/** Where an edge is cut. The same for both triangles at it. */
function between(a: Corner, b: Corner, axis: Axis, place: number, jagged: number): Corner {
  const [low, top] = a.at[axis] < b.at[axis] ? [a, b] : [b, a];
  const spot = ({ at }: Corner) => Math.round(37 * at.x + 91 * at.y + 53 * at.z);
  const jag = jagged && (hash(spot(low), spot(top)) - 0.5) * 2 * jagged;
  const exact = (place + jag - low.at[axis]) / (top.at[axis] - low.at[axis]);
  // An even cut may go right through a corner. A jagged one leaves no slivers.
  const share = jagged ? Math.min(0.98, Math.max(0.02, exact)) : exact;
  return {
    at: low.at.clone().lerp(top.at, share),
    normal: low.normal.clone().lerp(top.normal, share).normalize(),
    uv: low.uv.clone().lerp(top.uv, share),
    shade: low.shade + (top.shade - low.shade) * share,
  };
}

/** Makes a surface of them. Corners that are the same become one. */
export function shapeOf(corners: readonly Corner[]): THREE.BufferGeometry {
  const known = new Map<string, number>();
  const each: Corner[] = [];
  const faces = corners.map((corner) => {
    const { at, normal, uv, shade } = corner;
    const key = [...at, ...normal, ...uv, shade].map((v) => v.toFixed(4)).join();
    const old = known.get(key);
    if (old !== undefined) return old;
    known.set(key, each.length);
    return each.push(corner) - 1;
  });
  const shape = new THREE.BufferGeometry();
  const attach = (name: string, size: number, numbers: number[]) =>
    shape.setAttribute(name, new THREE.Float32BufferAttribute(numbers, size));
  const all = (numbers: (corner: Corner) => number[]) => each.flatMap(numbers);
  attach(
    "position",
    3,
    all(({ at }) => at.toArray()),
  );
  attach(
    "normal",
    3,
    all(({ normal }) => normal.toArray()),
  );
  attach(
    "uv",
    2,
    all(({ uv }) => uv.toArray()),
  );
  attach(
    "shade",
    1,
    all(({ shade }) => [shade]),
  );
  shape.setIndex(faces);
  return shape;
}
