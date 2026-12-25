/**
 * Turns a generated GLB into one the game can load: few triangles, proper
 * normals, one small texture, standing on the ground at its real size and
 * facing north (-z).
 *
 * usage: prepare-model.ts <in.glb> <out.glb> --height METRES --triangles N
 *        [--turn DEGREES] [--texture PIXELS]
 */

import { parseArgs } from "node:util";
import { Document, NodeIO, type vec3 } from "@gltf-transform/core";
import { MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

/** Faces that meet at more than this keep a hard edge between them. */
const CREASE_DEGREES = 50;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    height: { type: "string" },
    triangles: { type: "string" },
    turn: { type: "string", default: "0" },
    texture: { type: "string", default: "512" },
  },
});
const [source, target] = positionals;
const [height, triangles] = [Number(values.height), Number(values.triangles)];
if (!source || !target || !(height > 0) || !(triangles > 0)) {
  throw new Error("usage: prepare-model.ts <in.glb> <out.glb> --height METRES --triangles N");
}

const io = new NodeIO();
const input = (await io.read(source)).getRoot();
const node = input.listNodes().find((n) => n.getMesh());
const primitive = node?.getMesh()?.listPrimitives()[0];
const picture = primitive?.getMaterial()?.getBaseColorTexture()?.getImage() ?? undefined;
const points = primitive?.getAttribute("POSITION");
const uvs = primitive?.getAttribute("TEXCOORD_0")?.getArray();
const faces = primitive?.getIndices()?.getArray();
if (!node || !points || !uvs || !faces || !picture) {
  throw new Error(`${source}: expected one indexed mesh with a colour texture`);
}

const position = placed(points.getCount(), (i) => points.getElement(i, [0, 0, 0]));
await MeshoptSimplifier.ready;
const [kept] = MeshoptSimplifier.simplifyWithAttributes(
  Uint32Array.from(faces),
  position,
  3,
  Float32Array.from(uvs),
  2,
  [0.5, 0.5],
  null,
  triangles * 3,
  1,
  // Generated models are cut into many texture islands. Without this their
  // borders cannot be simplified and the count stops several times too high.
  ["Permissive", "Prune"],
);
await write(kept);
console.log(`${target}: ${kept.length / 3} triangles from ${faces.length / 3}`);

/** World positions, scaled, turned and centred with the lowest point at 0. */
function placed(count: number, read: (i: number) => vec3): Float32Array<ArrayBuffer> {
  const m = node?.getWorldMatrix() ?? [];
  const turn = (Number(values.turn) * Math.PI) / 180;
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  const out = new Float32Array(count * 3);
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < count; i++) {
    const [x, y, z] = read(i);
    const world = [0, 1, 2].map(
      (r) => (m[r] ?? 0) * x + (m[4 + r] ?? 0) * y + (m[8 + r] ?? 0) * z + (m[12 + r] ?? 0),
    );
    const [wx = 0, wy = 0, wz = 0] = world;
    const turned = [wx * cos + wz * sin, wy, wz * cos - wx * sin];
    out.set(turned, i * 3);
    for (let a = 0; a < 3; a++) {
      low[a] = Math.min(low[a] ?? 0, turned[a] ?? 0);
      high[a] = Math.max(high[a] ?? 0, turned[a] ?? 0);
    }
  }
  const scale = height / ((high[1] ?? 0) - (low[1] ?? 0));
  const origin = [
    ((low[0] ?? 0) + (high[0] ?? 0)) / 2,
    low[1],
    ((low[2] ?? 0) + (high[2] ?? 0)) / 2,
  ];
  for (let i = 0; i < out.length; i++) out[i] = ((out[i] ?? 0) - (origin[i % 3] ?? 0)) * scale;
  return out;
}

async function write(index: Uint32Array): Promise<void> {
  const normals = cornerNormals(index);
  const corners = new Map<string, number>();
  const out = { position: [] as number[], normal: [] as number[], uv: [] as number[] };
  const order = Array.from(index, (vertex, corner) => {
    const values = [
      ...position.subarray(vertex * 3, vertex * 3 + 3),
      ...normals.subarray(corner * 3, corner * 3 + 3),
      uvs?.[vertex * 2] ?? 0,
      uvs?.[vertex * 2 + 1] ?? 0,
    ];
    const key = values.map((v) => v.toFixed(4)).join();
    const known = corners.get(key);
    if (known !== undefined) return known;
    const next = corners.size;
    corners.set(key, next);
    out.position.push(...values.slice(0, 3));
    out.normal.push(...values.slice(3, 6));
    out.uv.push(...values.slice(6));
    return next;
  });

  const size = Number(values.texture);
  const image = await sharp(picture).resize(size, size).jpeg({ quality: 88 }).toBuffer();
  const document = new Document();
  const buffer = document.createBuffer();
  const accessor = (type: "VEC2" | "VEC3" | "SCALAR", array: Float32Array | Uint16Array) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const texture = document
    .createTexture()
    .setImage(new Uint8Array(image))
    .setMimeType("image/jpeg");
  const mesh = document.createMesh().addPrimitive(
    document
      .createPrimitive()
      .setIndices(accessor("SCALAR", Uint16Array.from(order)))
      .setAttribute("POSITION", accessor("VEC3", Float32Array.from(out.position)))
      .setAttribute("NORMAL", accessor("VEC3", Float32Array.from(out.normal)))
      .setAttribute("TEXCOORD_0", accessor("VEC2", Float32Array.from(out.uv)))
      .setMaterial(document.createMaterial().setBaseColorTexture(texture)),
  );
  document.createScene().addChild(document.createNode().setMesh(mesh));
  await io.write(target ?? "", document);
}

/** One normal per triangle corner, averaged over faces that meet smoothly. */
function cornerNormals(index: Uint32Array): Float32Array {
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
