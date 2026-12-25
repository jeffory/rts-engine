/**
 * Turns a generated GLB into one the game can load: few triangles, proper
 * normals, one small texture, standing on the ground at its real size and
 * facing north (-z).
 *
 * usage: prepare-model.ts <in.glb> <out.glb> --height METRES --triangles N
 *        [--turn DEGREES] [--texture PIXELS] [--broad TIMES]
 *        [--item <in.glb>,METRES,TRIANGLES,DEGREES]...
 *
 * `--broad` makes it wider and deeper, but no taller. Real proportions look thin
 * from far above.
 *
 * An item is what a soldier carries, as a model of its own: its file, how long
 * it is, how many triangles it gets, and how far it is turned. It hangs in the
 * air in front of the body, at `ITEM_AHEAD_M`, where the rig finds it. A second
 * one hangs in front of the first.
 */

import { parseArgs } from "node:util";
import { Document, NodeIO, type vec3 } from "@gltf-transform/core";
import { EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";
import * as THREE from "three";
import { piecesOf } from "../src/render/joints.ts";

/** Faces that meet at more than this keep a hard edge between them. */
const CREASE_DEGREES = 50;
/** From the middle of the body to the back end of the item, which is at x = 0. */
const ITEM_AHEAD_M = 1;
/** From there to the back end of the next. */
const NEXT_ITEM_M = 1.5;
/** Smaller pieces are left out. Nobody sees them, and some hang in the air. */
const SPECK_M = 0.035;
/** As many small pictures fit beside the large one. */
const MOST_ITEMS = 2;
/** The height of the middle of the item. */
const ITEM_UP_M = 1;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    height: { type: "string" },
    triangles: { type: "string" },
    turn: { type: "string", default: "0" },
    texture: { type: "string", default: "512" },
    broad: { type: "string", default: "1" },
    item: { type: "string", multiple: true, default: [] },
  },
});
const [source, target] = positionals;
const [height, triangles] = [Number(values.height), Number(values.triangles)];
if (!source || !target || !(height > 0) || !(triangles > 0)) {
  throw new Error("usage: prepare-model.ts <in.glb> <out.glb> --height METRES --triangles N");
}
const items = values.item.map((all) => {
  const [file = "", length, triangles, turn = "0"] = all.split(",");
  return { file, length: Number(length), triangles: Number(triangles), turn: Number(turn) };
});
if (items.some(({ length, triangles }) => !(length > 0 && triangles > 0))) {
  throw new Error("an item is given as <in.glb>,METRES,TRIANGLES,DEGREES");
}
if (items.length > MOST_ITEMS) throw new Error(`no more than ${MOST_ITEMS} items`);

interface Part {
  /** World positions, three numbers each. */
  position: Float32Array;
  uvs: Float32Array;
  index: Uint32Array;
  picture: Uint8Array;
}

await Promise.all([MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const parts = [
  await part(source, Number(values.turn), triangles, ([low, high]) => ({
    scale: height / (high[1] - low[1]),
    broad: Number(values.broad),
    origin: [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2],
    to: [0, 0, 0],
  })),
];
for (const [i, { file, length, triangles, turn }] of items.entries()) {
  parts.push(
    await part(file, turn, triangles, ([low, high]) => ({
      scale: length / (high[2] - low[2]),
      broad: 1,
      origin: [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, high[2]],
      to: [0, ITEM_UP_M, -ITEM_AHEAD_M - i * NEXT_ITEM_M],
    })),
  );
}
await write(parts);

type Box = readonly [low: vec3, high: vec3];
type Place = (box: Box) => { scale: number; broad: number; origin: vec3; to: vec3 };

/** Reads a model, turns it, puts it in its place and cuts its triangles. */
async function part(file: string, degrees: number, most: number, place: Place): Promise<Part> {
  const node = (await io.read(file))
    .getRoot()
    .listNodes()
    .find((n) => n.getMesh());
  const primitive = node?.getMesh()?.listPrimitives()[0];
  const picture = primitive?.getMaterial()?.getBaseColorTexture()?.getImage() ?? undefined;
  const points = primitive?.getAttribute("POSITION");
  const spots = primitive?.getAttribute("TEXCOORD_0");
  const faces = primitive?.getIndices()?.getArray();
  if (!node || !points || !spots || !faces || !picture) {
    throw new Error(`${file}: expected one indexed mesh with a colour texture`);
  }
  // By element, since both may be stored as small whole numbers.
  const uvs = new Float32Array(spots.getCount() * 2);
  for (let i = 0; i < spots.getCount(); i++) uvs.set(spots.getElement(i, [0, 0]), i * 2);
  const position = placed(node.getWorldMatrix(), points.getCount(), degrees, place, (i) =>
    points.getElement(i, [0, 0, 0]),
  );
  const kept = withoutSpecks(position, faces);
  const [index] = MeshoptSimplifier.simplifyWithAttributes(
    kept,
    position,
    3,
    uvs,
    2,
    [0.5, 0.5],
    null,
    Math.min(most * 3, kept.length),
    1,
    // Generated models are cut into many texture islands. Without this their
    // borders cannot be simplified and the count stops several times too high.
    ["Permissive", "Prune"],
  );
  console.log(`${file}: ${index.length / 3} triangles from ${faces.length / 3}`);
  return { position, uvs, index, picture };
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
  const { scale, broad, origin, to } = place([low, high]);
  for (let i = 0; i < out.length; i++) {
    const axis = i % 3;
    const times = axis === 1 ? scale : scale * broad;
    out[i] = ((out[i] ?? 0) - (origin[axis] ?? 0)) * times + (to[axis] ?? 0);
  }
  return out;
}

async function write(parts: readonly Part[]): Promise<void> {
  const { image, spots } = await atlas(parts);
  const corners = new Map<string, number>();
  const out = { position: [] as number[], normal: [] as number[], uv: [] as number[] };
  const order: number[] = [];
  parts.forEach(({ position, uvs, index }, which) => {
    const normals = cornerNormals(position, index);
    const { left, top, across, down } = spots[which] ?? { left: 0, top: 0, across: 1, down: 1 };
    index.forEach((vertex, corner) => {
      const values = [
        ...position.subarray(vertex * 3, vertex * 3 + 3),
        ...normals.subarray(corner * 3, corner * 3 + 3),
        left + (uvs[vertex * 2] ?? 0) * across,
        top + (uvs[vertex * 2 + 1] ?? 0) * down,
      ];
      const key = values.map((v) => v.toFixed(4)).join();
      let known = corners.get(key);
      if (known === undefined) {
        known = corners.size;
        corners.set(key, known);
        out.position.push(...values.slice(0, 3));
        out.normal.push(...values.slice(3, 6));
        out.uv.push(...values.slice(6));
      }
      order.push(known);
    });
  });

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
  console.log(`${target}: ${order.length / 3} triangles, ${corners.size} points`);
}

/** One picture for all parts. Items get half the size, right of the body. */
async function atlas(parts: readonly Part[]) {
  const size = Number(values.texture);
  const small = size / 2;
  const width = parts.length > 1 ? size + small : size;
  const images = await Promise.all(
    parts.map(({ picture }, i) => {
      const side = i === 0 ? size : small;
      return sharp(picture).resize(side, side).png().toBuffer();
    }),
  );
  const image = await sharp({
    create: { width, height: size, channels: 3, background: "#555" },
  })
    .composite(
      images.map((input, i) => ({
        input,
        left: i === 0 ? 0 : size,
        top: Math.max(0, i - 1) * small,
      })),
    )
    .jpeg({ quality: 88 })
    .toBuffer();
  const spots = parts.map((_, i) => {
    const side = i === 0 ? size : small;
    return {
      left: i === 0 ? 0 : size / width,
      top: (Math.max(0, i - 1) * small) / size,
      across: side / width,
      down: side / size,
    };
  });
  return { image, spots };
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
