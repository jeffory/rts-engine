/** Breaks a bone in two. Both ends are jagged, and one sees what is inside. */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";

/** Metres that the edge goes up and down. */
const JAGGED = 0.42;
/** How far the marrow lies below the edge, and how dark it is there. */
const [HOLLOW, MARROW] = [1.5, 0.02];
const RAW = 0.26;

interface Corner {
  at: THREE.Vector3;
  normal: THREE.Vector3;
  uv: THREE.Vector2;
  shade: number;
}

/**
 * What stays and what comes off, if it breaks at some height. The attribute
 * `shade` says how light each point is.
 */
export function broken(
  shape: THREE.BufferGeometry,
  high: number,
): [stump: THREE.BufferGeometry, piece: THREE.BufferGeometry] {
  const [at, facing, corners] = [
    shape.getAttribute("position"),
    shape.getAttribute("normal"),
    shape.getAttribute("uv"),
  ];
  const all = Array.from({ length: at.count }, (_, i): Corner => {
    return {
      at: new THREE.Vector3().fromBufferAttribute(at, i),
      normal: new THREE.Vector3().fromBufferAttribute(facing, i),
      uv: new THREE.Vector2(corners.getX(i), corners.getY(i)),
      shade: 1,
    };
  });
  const [below, above] = [[] as Corner[], [] as Corner[]];
  const edge: [Corner, Corner][] = [];
  const faces = shape.getIndex()?.array ?? [];
  for (let t = 0; t < faces.length; t += 3) {
    const three = [0, 1, 2].map((k) => all[faces[t + k] ?? 0] as Corner);
    const lower = three.filter((corner) => corner.at.y <= high).length;
    if (lower === 0 || lower === 3) {
      (lower ? below : above).push(...three);
      continue;
    }
    // Turned so that the one that is alone on its side comes first.
    const alone = three.findIndex(({ at }) => at.y <= high === (lower === 1));
    const [a, b, c] = [0, 1, 2].map((k) => three[(alone + k) % 3] as Corner) as [
      Corner,
      Corner,
      Corner,
    ];
    const [ab, ac] = [cut(a, b, high), cut(a, c, high)];
    const [own, other] = lower === 1 ? [below, above] : [above, below];
    own.push(a, ab, ac);
    other.push(ab, b, c, ab, c, ac);
    edge.push(lower === 1 ? [ac, ab] : [ab, ac]);
  }
  const middle = edge
    .reduce((sum, [{ at }]) => sum.add(at), new THREE.Vector3())
    .divideScalar(Math.max(1, edge.length));
  // The front of the bone has the colour of bone. The rest may be covered in skin.
  const front = edge.reduce(
    (most, [one]) => (one.at.z > most.at.z ? one : most),
    edge[0]?.[0] ?? (all[0] as Corner),
  );
  for (const [half, up] of [
    [below, 1],
    [above, -1],
  ] as const) {
    const deep = middle.clone().setY(middle.y - up * HOLLOW);
    const centre = { at: deep, normal: new THREE.Vector3(0, up, 0), uv: front.uv, shade: MARROW };
    for (const [from, to] of edge) {
      const [a, b] = [from, to].map(({ at }) => {
        const normal = deep.clone().sub(at).setY(up).normalize();
        return { at, normal, uv: front.uv, shade: RAW };
      });
      if (a && b) half.push(...(up > 0 ? [a, b, centre] : [b, a, centre]));
    }
  }
  return [joined(below), joined(above)];
}

/** Where an edge breaks. The same for both triangles at it. */
function cut(a: Corner, b: Corner, high: number): Corner {
  const [low, top] = a.at.y < b.at.y ? [a, b] : [b, a];
  const rise = top.at.y - low.at.y;
  const place = (corner: Corner) =>
    Math.round(37 * corner.at.x + 91 * corner.at.y + 53 * corner.at.z);
  const jag = (hash(place(low), place(top)) - 0.5) * 2 * JAGGED;
  const share = Math.min(0.98, Math.max(0.02, (high + jag - low.at.y) / rise));
  return {
    at: low.at.clone().lerp(top.at, share),
    normal: low.normal.clone().lerp(top.normal, share).normalize(),
    uv: low.uv.clone().lerp(top.uv, share),
    shade: 1,
  };
}

function joined(corners: readonly Corner[]): THREE.BufferGeometry {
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
  attach(
    "position",
    3,
    each.flatMap(({ at }) => at.toArray()),
  );
  attach(
    "normal",
    3,
    each.flatMap(({ normal }) => normal.toArray()),
  );
  attach(
    "uv",
    2,
    each.flatMap(({ uv }) => uv.toArray()),
  );
  attach(
    "shade",
    1,
    each.map(({ shade }) => shade),
  );
  shape.setIndex(faces);
  return shape;
}
