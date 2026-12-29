/** What the tools that make models smaller have in common. */

import {
  type Accessor,
  type Document,
  type Material,
  type mat4,
  NodeIO,
  type vec3,
} from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptSimplifier } from "meshoptimizer";
import * as THREE from "three";
import { piecesOf } from "../src/render/joints.ts";

/** Faces that meet at more than this keep a hard edge between them. */
const CREASE_DEGREES = 50;
/** Smaller pieces are left out. Nobody sees them, and some hang in the air. */
const SPECK_M = 0.035;

export interface Part {
  /** World positions, three numbers each. */
  position: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
  picture: Uint8Array;
}

/** Where the picture of a part is in the one for all, from 0 to 1. */
export interface Spot {
  left: number;
  top: number;
  across: number;
  down: number;
}

await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
export const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder });

export type Box = readonly [low: vec3, high: vec3];
export type Keeps = (x: number, y: number, z: number, up: number) => boolean;
export type Place = (box: Box) => { scale: number; broad: number; origin: vec3; to: vec3 };

/**
 * Reads a model, turns it, puts it in its place and cuts its triangles. The
 * higher `seams` is, the less may its picture be pulled over the gaps in it.
 * `name` is the mesh to take, if there are several, and `keeps` says of the
 * middle of a triangle, as it is in the file, and of how much that faces up
 * from -1 to 1, whether it is wanted.
 */
export async function part(
  file: string,
  degrees: number,
  most: number,
  place: Place,
  seams = 0.5,
  name?: string,
  keeps?: Keeps,
): Promise<Part> {
  const node = (await io.read(file))
    .getRoot()
    .listNodes()
    .find((n) => n.getMesh() && (name === undefined || n.getName() === name));
  const primitive = node?.getMesh()?.listPrimitives()[0];
  const picture = primitive?.getMaterial()?.getBaseColorTexture()?.getImage() ?? undefined;
  const points = primitive?.getAttribute("POSITION");
  const spots = primitive?.getAttribute("TEXCOORD_0");
  const faces = primitive?.getIndices()?.getArray();
  if (!node || !points || !spots || !faces || !picture) {
    throw new Error(`${file}: expected an indexed mesh ${name ?? ""} with a colour texture`);
  }
  // By element, since both may be stored as small whole numbers.
  const uvs = new Float32Array(spots.getCount() * 2);
  for (let i = 0; i < spots.getCount(); i++) uvs.set(spots.getElement(i, [0, 0]), i * 2);
  const position = placed(node.getWorldMatrix(), points.getCount(), degrees, place, (i) =>
    points.getElement(i, [0, 0, 0]),
  );
  const wanted = keeps ? chosen(node.getWorldMatrix(), points, faces, keeps) : faces;
  const index = withoutSpecks(position, wanted);
  const made = simpler({ position, uvs, index, picture }, most, seams);
  console.log(`${name ?? file}: ${made.index.length / 3} triangles from ${index.length / 3}`);
  return made;
}

/** With at most so many triangles, if that can be done. Points only ever go where another one was. */
export function simpler(shape: Part, most: number, seams = 0.5): Part {
  const [index] = MeshoptSimplifier.simplifyWithAttributes(
    shape.index,
    shape.position,
    3,
    shape.uvs,
    2,
    [seams, seams],
    null,
    Math.min(most * 3, shape.index.length),
    1,
    // Generated models are cut into many texture islands. Without this their
    // borders cannot be simplified and the count stops several times too high.
    ["Permissive", "Prune"],
  );
  return { ...shape, index };
}

function chosen(matrix: mat4, points: Accessor, faces: ArrayLike<number>, keeps: Keeps): number[] {
  const corner = (i: number) => inWorld(matrix, points.getElement(faces[i] ?? 0, [0, 0, 0]));
  return Array.from(faces).filter((_, i) => {
    const first = i - (i % 3);
    const [a, b, c] = [corner(first), corner(first + 1), corner(first + 2)];
    const [x, y, z] = [0, 1, 2].map((k) => ((a[k] ?? 0) + (b[k] ?? 0) + (c[k] ?? 0)) / 3) as vec3;
    const [ux, uz, vx, vz] = [b[0] - a[0], b[2] - a[2], c[0] - a[0], c[2] - a[2]];
    const [uy, vy] = [b[1] - a[1], c[1] - a[1]];
    const up = uz * vx - ux * vz;
    const area = Math.hypot(uy * vz - uz * vy, up, ux * vy - uy * vx);
    return keeps(x, y, z, up / (area || 1));
  });
}

export function inWorld(
  m: ArrayLike<number>,
  [x, y, z]: ArrayLike<number> & Iterable<number>,
): vec3 {
  const of = (row: number) =>
    (m[row] ?? 0) * (x ?? 0) +
    (m[4 + row] ?? 0) * (y ?? 0) +
    (m[8 + row] ?? 0) * (z ?? 0) +
    (m[12 + row] ?? 0);
  return [of(0), of(1), of(2)];
}

function withoutSpecks(position: Float32Array, faces: ArrayLike<number>): Uint32Array {
  const all = Array.from(faces);
  const at = new THREE.BufferAttribute(position, 3);
  const pieces = piecesOf(at, all);
  const boxes = new Map<number, THREE.Box3>();
  const point = new THREE.Vector3();
  pieces.forEach((piece, i) => {
    const box = boxes.get(piece) ?? new THREE.Box3();
    boxes.set(piece, box.expandByPoint(point.fromBufferAttribute(at, i)));
  });
  const seen = (corner: number) => {
    const size = boxes.get(pieces[corner] ?? 0)?.getSize(point);
    return size !== undefined && Math.max(...size.toArray()) >= SPECK_M;
  };
  return Uint32Array.from(all.filter((_, i) => seen(all[i - (i % 3)] ?? 0)));
}

function placed(
  m: readonly number[],
  count: number,
  degrees: number,
  place: Place,
  read: (i: number) => vec3,
): Float32Array<ArrayBuffer> {
  const turn = (degrees * Math.PI) / 180;
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const out = new Float32Array(count * 3);
  const low: vec3 = [Infinity, Infinity, Infinity];
  const high: vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const [wx, wy, wz] = inWorld(m, read(i));
    const turned = [wx * cos + wz * sin, wy, wz * cos - wx * sin];
    out.set(turned, i * 3);
    for (let a = 0; a < 3; a++) {
      low[a] = Math.min(low[a] ?? 0, turned[a] ?? 0);
      high[a] = Math.max(high[a] ?? 0, turned[a] ?? 0);
    }
  }
  const { scale, broad, origin, to } = place([low, high]);
  for (let i = 0; i < out.length; i++) {
    const axis = i % 3;
    const times = axis === 1 ? scale : scale * broad;
    out[i] = ((out[i] ?? 0) - (origin[axis] ?? 0)) * times + (to[axis] ?? 0);
  }
  return out;
}

/** Collects the corners of parts, each one once. */
export class Corners {
  readonly #known = new Map<string, number>();
  readonly #out = { position: [] as number[], normal: [] as number[], uv: [] as number[] };
  readonly #order: number[] = [];

  get triangles(): number {
    return this.#order.length / 3;
  }
  get points(): number {
    return this.#known.size;
  }

  add({ position, uvs, index }: Part, { left, top, across, down }: Spot): void {
    const normals = cornerNormals(position, index);
    index.forEach((vertex, corner) => {
      const values = [
        ...position.subarray(vertex * 3, vertex * 3 + 3),
        ...normals.subarray(corner * 3, corner * 3 + 3),
        left + (uvs[vertex * 2] ?? 0) * across,
        top + (uvs[vertex * 2 + 1] ?? 0) * down,
      ];
      const key = values.map((v) => v.toFixed(4)).join();
      let known = this.#known.get(key);
      if (known === undefined) {
        known = this.#known.size;
        this.#known.set(key, known);
        this.#out.position.push(...values.slice(0, 3));
        this.#out.normal.push(...values.slice(3, 6));
        this.#out.uv.push(...values.slice(6));
      }
      this.#order.push(known);
    });
  }

  /** A mesh of its own in a file. */
  write(document: Document, material: Material, name = ""): void {
    const buffer = document.getRoot().listBuffers()[0] ?? document.createBuffer();
    const accessor = (type: "VEC2" | "VEC3" | "SCALAR", array: Float32Array | Uint16Array) =>
      document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
    const { position, normal, uv } = this.#out;
    const primitive = document
      .createPrimitive()
      .setIndices(accessor("SCALAR", Uint16Array.from(this.#order)))
      .setAttribute("POSITION", accessor("VEC3", Float32Array.from(position)))
      .setAttribute("NORMAL", accessor("VEC3", Float32Array.from(normal)))
      .setAttribute("TEXCOORD_0", accessor("VEC2", Float32Array.from(uv)))
      .setMaterial(material);
    const scene = document.getRoot().listScenes()[0] ?? document.createScene();
    const mesh = document.createMesh(name).addPrimitive(primitive);
    scene.addChild(document.createNode(name).setMesh(mesh));
  }
}

/** A material that is nothing but a picture. */
export function pictured(document: Document, jpeg: Uint8Array): Material {
  const texture = document.createTexture().setImage(new Uint8Array(jpeg)).setMimeType("image/jpeg");
  return document.createMaterial().setBaseColorTexture(texture);
}

/** One normal per triangle corner, averaged over faces that meet smoothly. */
function cornerNormals(position: Float32Array, index: Uint32Array): Float32Array {
  const face = (t: number) => {
    const [a = 0, b = 0, c = 0] = index.subarray(t * 3, t * 3 + 3);
    const p = (v: number, axis: number) => position[v * 3 + axis] ?? 0;
    const u = [0, 1, 2].map((k) => p(b, k) - p(a, k)) as vec3;
    const v = [0, 1, 2].map((k) => p(c, k) - p(a, k)) as vec3;
    return [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ] as vec3;
  };
  const at = (vertex: number) =>
    [...position.subarray(vertex * 3, vertex * 3 + 3)].map((v) => v.toFixed(4)).join();
  const faceNormals = Array.from({ length: index.length / 3 }, (_, t) => face(t));
  const meeting = new Map<string, number[]>();
  index.forEach((vertex, corner) => {
    const key = at(vertex);
    meeting.set(key, [...(meeting.get(key) ?? []), Math.floor(corner / 3)]);
  });
  const limit = Math.cos((CREASE_DEGREES * Math.PI) / 180);
  const out = new Float32Array(index.length * 3);
  index.forEach((vertex, corner) => {
    const own = faceNormals[Math.floor(corner / 3)] ?? [0, 1, 0];
    const sum: vec3 = [0, 0, 0];
    for (const t of meeting.get(at(vertex)) ?? []) {
      const other = faceNormals[t] ?? [0, 0, 0];
      const dot = own[0] * other[0] + own[1] * other[1] + own[2] * other[2];
      if (dot < limit * Math.hypot(...own) * Math.hypot(...other)) continue;
      for (let k = 0; k < 3; k++) sum[k] = (sum[k] ?? 0) + (other[k] ?? 0);
    }
    const length = Math.hypot(...sum);
    out.set(length > 0 ? sum.map((v) => v / length) : [0, 1, 0], corner * 3);
  });
  return out;
}
