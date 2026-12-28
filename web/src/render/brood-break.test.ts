import * as THREE from "three";
import { expect, test } from "vitest";
import { broken } from "./brood-break.ts";
import { loadShapes } from "./testing.ts";

/** Edges with a triangle on one side only, for points in the same place. */
function open(shape: THREE.BufferGeometry): THREE.Vector3[] {
  const [at, faces] = [shape.getAttribute("position"), shape.getIndex()?.array ?? []];
  const name = (i: number) =>
    [at.getX(i), at.getY(i), at.getZ(i)].map((v) => v.toFixed(3)).join(" ");
  const edges = new Map<string, number[]>();
  for (let t = 0; t < faces.length; t += 3) {
    for (const [a, b] of [
      [0, 1],
      [1, 2],
      [2, 0],
    ] as const) {
      const [from, to] = [faces[t + a] ?? 0, faces[t + b] ?? 0];
      if (name(from) === name(to)) continue;
      const key = [name(from), name(to)].sort().join("|");
      edges.set(key, [...(edges.get(key) ?? []), from]);
    }
  }
  return [...edges.values()]
    .filter((users) => users.length % 2 === 1)
    .map(([i = 0]) => new THREE.Vector3().fromBufferAttribute(at, i));
}

test("a rib breaks into two pieces, and neither of them is hollow", async () => {
  const rib = (await loadShapes("brood")).get("rib") as THREE.BufferGeometry;
  const [stump, piece] = broken(rib, 3.2);
  for (const part of [stump, piece]) {
    // It may be open at its foot, which is in the ground.
    expect(open(part).filter(({ y }) => y > 1.5)).toEqual([]);
    for (const name of ["position", "normal", "uv", "shade"]) {
      expect(part.getAttribute(name).array.every(Number.isFinite), name).toBe(true);
    }
  }
  const heights = (shape: THREE.BufferGeometry) => {
    shape.computeBoundingBox();
    return shape.boundingBox as THREE.Box3;
  };
  expect(heights(stump).max.y).toBeGreaterThan(3.2);
  expect(heights(stump).max.y).toBeLessThan(4.2);
  expect(heights(piece).min.y).toBeLessThan(3.2);
  expect(heights(piece).min.y).toBeGreaterThan(2.2);
  const triangles = ((stump.getIndex()?.count ?? 0) + (piece.getIndex()?.count ?? 0)) / 3;
  expect(triangles).toBeLessThan((rib.getIndex()?.count ?? 0) / 3 + 150);
});
