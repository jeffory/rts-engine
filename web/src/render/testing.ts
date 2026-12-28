/** Lets tests bend the real models without a graphics card. */

import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import * as THREE from "three";
import { NUMBERS_PER_BONE, type Spot } from "./joints.ts";

export async function loadGeometry(model: string): Promise<THREE.BufferGeometry> {
  const path = fileURLToPath(new URL(`../models/${model}.glb`, import.meta.url));
  const primitive = (await new NodeIO().read(path)).getRoot().listMeshes()[0]?.listPrimitives()[0];
  const points = primitive?.getAttribute("POSITION")?.getArray();
  const faces = primitive?.getIndices()?.getArray();
  if (!points || !faces) throw new Error(`${model} has no mesh`);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(points), 3));
  geometry.setIndex(Array.from(faces));
  return geometry;
}

/** All meshes of a file by the names of what they are on. */
export async function loadShapes(model: string): Promise<Map<string, THREE.BufferGeometry>> {
  const path = fileURLToPath(new URL(`../models/${model}.glb`, import.meta.url));
  const shapes = new Map<string, THREE.BufferGeometry>();
  for (const node of (await new NodeIO().read(path)).getRoot().listNodes()) {
    const primitive = node.getMesh()?.listPrimitives()[0];
    if (!primitive) continue;
    const shape = new THREE.BufferGeometry();
    for (const [name, semantic, size] of [
      ["position", "POSITION", 3],
      ["normal", "NORMAL", 3],
      ["uv", "TEXCOORD_0", 2],
    ] as const) {
      const numbers = Float32Array.from(primitive.getAttribute(semantic)?.getArray() ?? []);
      shape.setAttribute(name, new THREE.BufferAttribute(numbers, size));
    }
    shape.setIndex(Array.from(primitive.getIndices()?.getArray() ?? []));
    shapes.set(node.getName(), shape);
  }
  return shapes;
}

/** A few points of a surface with joints, as bending all of a large one takes long. */
export function thinned(
  geometry: THREE.BufferGeometry,
  keeps: (point: THREE.Vector3, index: number) => boolean,
): THREE.BufferGeometry {
  const at = geometry.getAttribute("position");
  const point = new THREE.Vector3();
  const kept = Array.from({ length: at.count }, (_, i) => i).filter((i) =>
    keeps(point.fromBufferAttribute(at, i), i),
  );
  const few = new THREE.BufferGeometry();
  for (const name of ["position", "boneIds", "boneShares"]) {
    const from = geometry.getAttribute(name);
    const numbers = kept.flatMap((i) =>
      Array.from({ length: from.itemSize }, (_, k) => from.getComponent(i, k)),
    );
    few.setAttribute(name, new THREE.BufferAttribute(Float32Array.from(numbers), from.itemSize));
  }
  return few;
}

/** Bones of each point that carry at least this share of it. */
export function bonesOf(geometry: THREE.BufferGeometry, least: number): Set<number>[] {
  const [ids, shares] = [geometry.getAttribute("boneIds"), geometry.getAttribute("boneShares")];
  return Array.from({ length: ids.count }, (_, i) => {
    const slots = [0, 1, 2, 3].filter((k) => shares.getComponent(i, k) >= least);
    return new Set(slots.map((k) => ids.getComponent(i, k)));
  });
}

/** Where a bone takes a point of the model. */
export function carry(
  bones: Float32Array,
  bone: number,
  [x, y, z]: Spot,
): [x: number, y: number, z: number] {
  const row = (axis: number) => {
    const at = bone * NUMBERS_PER_BONE + axis * 4;
    const [a = 0, b = 0, c = 0, d = 0] = bones.subarray(at, at + 4);
    return a * x + b * y + c * z + d;
  };
  return [row(0), row(1), row(2)];
}

/** Where every point of a surface ends up, the way the vertex shader does it. */
export function bent(
  geometry: THREE.BufferGeometry,
  bones: Float32Array,
): { bone: number; x: number; y: number; z: number }[] {
  const at = geometry.getAttribute("position");
  const [ids, shares] = [geometry.getAttribute("boneIds"), geometry.getAttribute("boneShares")];
  return Array.from({ length: at.count }, (_, i) => {
    const rest: Spot = [at.getX(i), at.getY(i), at.getZ(i)];
    const out = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      const share = shares.getComponent(i, k);
      if (share === 0) continue;
      const moved = carry(bones, ids.getComponent(i, k), rest);
      for (let axis = 0; axis < 3; axis++)
        out[axis] = (out[axis] ?? 0) + share * (moved[axis] ?? 0);
    }
    const [x = 0, y = 0, z = 0] = out;
    return { bone: ids.getComponent(i, 0), x, y, z };
  });
}

/** By how many metres the edge gets longer that is stretched most. */
export function stretched(geometry: THREE.BufferGeometry, bones: Float32Array): number {
  const at = geometry.getAttribute("position");
  const all = bent(geometry, bones);
  const faces = Array.from(geometry.getIndex()?.array ?? []);
  const longer = (a = 0, b = 0) => {
    const [p, q] = [all[a], all[b]];
    if (!p || !q) return 0;
    const rest = [at.getX(a) - at.getX(b), at.getY(a) - at.getY(b), at.getZ(a) - at.getZ(b)];
    return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) - Math.hypot(...rest);
  };
  let most = 0;
  for (let t = 0; t < faces.length; t += 3) {
    const [a, b, c] = faces.slice(t, t + 3);
    most = Math.max(most, longer(a, b), longer(b, c), longer(c, a));
  }
  return most;
}
