/** Breaks a bone in two. Both ends are jagged, and one sees what is inside. */

import * as THREE from "three";
import { type Corner, cornersOf, cutAt, shapeOf } from "./mesh-cut.ts";

/** Metres that the edge goes up and down, and how far the marrow lies below it. */
const RIB = { jagged: 0.42, hollow: 1.5 };
/** How dark the marrow is. */
const MARROW = 0.02;
const RAW = 0.26;

/**
 * What stays and what comes off, if it breaks at some height. The attribute
 * `shade` says how light each point is.
 */
export function broken(
  shape: THREE.BufferGeometry,
  high: number,
  { jagged, hollow } = RIB,
): [stump: THREE.BufferGeometry, piece: THREE.BufferGeometry] {
  const all = cornersOf(shape);
  const { below, above, edge } = cutAt(all, "y", high, jagged);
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
    const deep = middle.clone().setY(middle.y - up * hollow);
    const centre = { at: deep, normal: new THREE.Vector3(0, up, 0), uv: front.uv, shade: MARROW };
    for (const [from, to] of edge) {
      const [a, b] = [from, to].map(({ at }) => {
        const normal = deep.clone().sub(at).setY(up).normalize();
        return { at, normal, uv: front.uv, shade: RAW };
      });
      if (a && b) half.push(...(up > 0 ? [a, b, centre] : [b, a, centre]));
    }
  }
  return [shapeOf(below), shapeOf(above)];
}
