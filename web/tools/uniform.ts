/**
 * Paints the parts of a soldier's uniform in colours of their own: plates light,
 * cloth dark, boots and gloves nearly black. Tripo gave all of them about the same
 * one. What was in the picture still shows, as seams and folds.
 *
 * usage: uniform.ts <in.glb> <out.glb> [rifleman | mortar | engineer]
 */

import type { vec3 } from "@gltf-transform/core";
import sharp from "sharp";
import * as THREE from "three";
import { piecesOf } from "../src/render/joints.ts";
import { ACROSS, DOWN, STUFFS } from "../src/render/soldier/kit.ts";
import { io } from "./model-parts.ts";
import { eachPixel, type Spot2 } from "./pixels.ts";

/** Pixels beyond an edge, for when the picture is seen smaller. */
const MARGIN = 2;
/** What hangs further ahead than this is carried, and keeps its colours. */
const CARRIED_Z = -0.6;

interface Cloth {
  colour: vec3;
  /** How much of the seams and folds shows. */
  folds: number;
  /** How much dust there is on it near the ground. */
  dust: number;
}

const PLATE: Cloth = { colour: [123, 128, 102], folds: 1.6, dust: 0.35 };
const JACKET: Cloth = { colour: [62, 62, 45], folds: 1.7, dust: 0.3 };
const TROUSERS: Cloth = { colour: [53, 50, 39], folds: 1.8, dust: 0.3 };
const LEATHER: Cloth = { colour: [48, 39, 28], folds: 1.3, dust: 0.2 };
const BOOT: Cloth = { colour: [33, 29, 25], folds: 1.4, dust: 0.45 };
const GLOVE: Cloth = { colour: [31, 30, 27], folds: 0.9, dust: 0 };
const VISOR: Cloth = { colour: [16, 20, 21], folds: 0.3, dust: 0 };
/** What is on the back. */
const CANVAS: Cloth = { colour: [72, 73, 51], folds: 1.3, dust: 0 };
const METAL: Cloth = { colour: [52, 56, 50], folds: 1.3, dust: 0 };
const KIT: Record<(typeof STUFFS)[number], vec3> = {
  canvas: [72, 73, 51],
  mat: [92, 86, 60],
  leather: [44, 36, 26],
  metal: [52, 56, 50],
  rocket: [70, 76, 50],
  tip: [104, 36, 26],
};
const DUST: vec3 = [122, 99, 66];

type ClothAt = (place: vec3, normal: vec3) => Cloth;
/** Which part of the uniform a place on the spread-out soldier belongs to. He faces -z. */
const rifleman: ClothAt = ([x, y, z], [, up, back]) => {
  const out = Math.abs(x);
  if (out > 0.865) return GLOVE;
  if (out > 0.595) return back > -0.15 || up > 0.6 ? PLATE : JACKET;
  if (out > 0.25 && y > 1.5) return out < 0.49 && y > 1.69 ? PLATE : JACKET;
  if (y > 1.8 && (z < -0.05 || y > 1.865)) {
    const slit = z < -0.1 && out < 0.112 && y > 1.932 && y < 1.967;
    return slit ? VISOR : PLATE;
  }
  if (y > 1.72) return out > 0.135 ? LEATHER : JACKET;
  if (y > 1.385) return PLATE;
  if (y > 1.275) return JACKET;
  if (y > 1.232) return LEATHER;
  if (y > 1.045) return JACKET;
  if (y > 0.655) return TROUSERS;
  if (y > 0.462) return z < -0.015 ? PLATE : TROUSERS;
  if (y > 0.13 && z < 0.065) return PLATE;
  return y > 0.25 ? TROUSERS : BOOT;
};
/** He has the same uniform, but no plates on his forearms, and stands further ahead. */
const mortar: ClothAt = ([x, y, z], normal) =>
  Math.abs(x) > 0.49 && Math.abs(x) < 0.865 ? JACKET : rifleman([x, y, z + 0.12], normal);
/** A mask with a window, a vest, and gloves up to the elbows. */
const engineer: ClothAt = ([x, y, z], normal) => {
  const out = Math.abs(x);
  if (out > 0.65) return LEATHER;
  if (out > 0.23 && y > 1.45) return out < 0.47 && y > 1.63 ? PLATE : JACKET;
  if (y > 1.735) {
    const window = z < -0.25 && out < 0.097 && y > 1.803 && y < 1.89;
    return window ? VISOR : PLATE;
  }
  if (y > 1.69 && out < 0.15) return JACKET;
  if (y > 1.385) return PLATE;
  if (y > 1.255) return JACKET;
  if (y > 1.2) return LEATHER;
  return y > 1.02 ? JACKET : rifleman([x, Math.min(y, 1.04), z + 0.14], normal);
};
const BUILDS = {
  rifleman: { clothAt: rifleman, pack: undefined },
  mortar: { clothAt: mortar, pack: METAL },
  engineer: { clothAt: engineer, pack: CANVAS },
};

/** Places within one pixel. */
const CLOSE: readonly Spot2[] = [0.17, 0.5, 0.83].flatMap((x) =>
  [0.17, 0.5, 0.83].map((y): Spot2 => [x, y]),
);
/** What is between three corners. */
const mixed = (of: readonly vec3[], weights: vec3): vec3 =>
  [0, 1, 2].map((axis) =>
    weights.reduce((sum, share, k) => sum + share * (of[k]?.[axis] ?? 0), 0),
  ) as vec3;
const bright = ([r, g, b]: vec3) => 0.3 * r + 0.6 * g + 0.1 * b;
/** The same number for the same place, from -1 to 1. */
function grain(x: number, y: number, z: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return 2 * (n - Math.floor(n)) - 1;
}
/** Blotches of about so many metres. */
function blotch([x, y, z]: vec3, metres: number): number {
  const [a, b, c] = [x / metres, y / metres, z / metres];
  return (
    (Math.sin(a * 2.1 + Math.sin(b * 1.7)) + Math.sin(b * 2.3 + c) + Math.sin(c * 1.9 + a)) / 3
  );
}

const [source, target, build = "rifleman"] = process.argv.slice(2);
const built = BUILDS[build as keyof typeof BUILDS];
if (!source || !target || !built) {
  throw new Error("usage: uniform.ts <in.glb> <out.glb> [rifleman | mortar | engineer]");
}
const document = await io.read(source);
const [primitive] = document.getRoot().listMeshes()[0]?.listPrimitives() ?? [];
const texture = primitive?.getMaterial()?.getBaseColorTexture();
const [points, spots, normals] = ["POSITION", "TEXCOORD_0", "NORMAL"].map((name) =>
  primitive?.getAttribute(name),
);
const faces = primitive?.getIndices();
const picture = texture?.getImage();
if (!texture || !points || !spots || !normals || !faces || !picture) {
  throw new Error(`${source}: expected one mesh with a picture`);
}
const raw = { resolveWithObject: true } as const;
const { data, info } = await sharp(picture).removeAlpha().raw().toBuffer(raw);
// What is lighter or darker than its surroundings are the seams and folds.
const soft = await sharp(picture).removeAlpha().blur(7).raw().toBuffer();
// Of somebody with a pack, the body is the largest piece. The box of the pack gets
// one colour. What is in it stays as it is, as do lamps beside the head.
const corners = Array.from({ length: faces.getCount() }, (_, i) => faces.getScalar(i));
const places = new THREE.BufferAttribute(Float32Array.from(points.getArray() ?? []), 3);
const pieces = piecesOf(places, corners);
const sizes = new Map<number, number>();
const bottoms = new Map<number, number>();
pieces.forEach((piece, i) => {
  if (places.getZ(i) < CARRIED_Z) return;
  sizes.set(piece, (sizes.get(piece) ?? 0) + 1);
  bottoms.set(piece, Math.min(bottoms.get(piece) ?? 9, places.getY(i)));
});
const person = [...sizes].sort(([, a], [, b]) => b - a)[0]?.[0];
const onTheBack = [...bottoms].filter(([piece]) => piece !== person);
const box = onTheBack.sort(([, a], [, b]) => a - b)[0]?.[0];
const size: Spot2 = [info.width, info.height];
const nearest = new Float32Array(info.width * info.height).fill(Number.POSITIVE_INFINITY);
const out = Buffer.from(data);

for (let t = 0; t < faces.getCount(); t += 3) {
  const own = [0, 1, 2].map((k) => faces.getScalar(t + k));
  const at = own.map((i) => points.getElement(i, [0, 0, 0]) as vec3);
  if ((at[0]?.[2] ?? 0) < CARRIED_Z) continue;
  const piece = pieces[own[0] ?? 0];
  const { clothAt, pack } = built;
  if (pack && piece !== person && piece !== box) continue;
  const cloth: ClothAt = pack && piece === box ? () => pack : clothAt;
  const facing = own.map((i) => normals.getElement(i, [0, 0, 0]) as vec3);
  const ends = own.map((i): Spot2 => {
    const [u = 0, v = 0] = spots.getElement(i, [0, 0]);
    return [u * size[0], v * size[1]];
  });
  eachPixel(ends, size, MARGIN, (x, y, near) => {
    const { weights, off } = near(x + 0.5, y + 0.5);
    const pixel = y * info.width + x;
    if (off > MARGIN || off >= (nearest[pixel] ?? 0)) return;
    nearest[pixel] = off;
    const [place, normal] = [mixed(at, weights), mixed(facing, weights)];
    // Where two parts meet, a pixel has some of both.
    const parts = CLOSE.map(([right, down]) => {
      const { weights } = near(x + right, y + down);
      return cloth(mixed(at, weights), mixed(facing, weights));
    });
    const mean = (of: (part: Cloth) => number) =>
      parts.reduce((sum, part) => sum + of(part), 0) / parts.length;
    const colour = [0, 1, 2].map((c) => mean((part) => part.colour[c] ?? 0));
    const [folds, dust] = [mean((part) => part.folds), mean((part) => part.dust)];
    const i = pixel * 3;
    const shown = bright([data[i] ?? 0, data[i + 1] ?? 0, data[i + 2] ?? 0]);
    const around = bright([soft[i] ?? 0, soft[i + 1] ?? 0, soft[i + 2] ?? 0]);
    const fold = Math.max(0.35, Math.min(1.7, (shown + 6) / (around + 6)) ** folds);
    // Light comes from above, and plates are worn in places.
    const lit = 0.9 + 0.16 * normal[1];
    const worn = 1 + 0.07 * blotch(place, 0.09) + 0.03 * grain(...place);
    const low = Math.max(0, 1 - place[1] / 0.55) * (0.65 + 0.35 * blotch(place, 0.06));
    for (let c = 0; c < 3; c++) {
      const clean = (colour[c] ?? 0) * fold * lit * worn;
      const mixedIn = clean + ((DUST[c] ?? 0) - clean) * Math.max(0, dust * low);
      out[i + c] = Math.max(0, Math.min(255, Math.round(mixedIn)));
    }
  });
}

// The pieces of kit get a field each in the lower right corner, if nothing else is
// there. Every face shows one whole field, so its seams and worn edges go around each box.
const [left, top] = [(info.width * 2) / 3, info.height / 2];
const isFree = corners.every((i) => {
  const [u = 0, v = 0] = spots.getElement(i, [0, 0]);
  // What is beside it may touch its edge.
  return u * info.width < left + 2 * MARGIN || v * info.height < top + 2 * MARGIN;
});
for (let y = top; isFree && y < info.height; y++) {
  for (let x = left; x < info.width; x++) {
    const [across, down] = [(ACROSS * (x - left)) / left, (DOWN * (y - top)) / top];
    const n = Math.floor(2 * across) + ACROSS * Math.floor(down);
    const colour = KIT[STUFFS[n] ?? "canvas"];
    const [right, low] = [(2 * across) % 1, down % 1];
    const edge = Math.min(right, low, 1 - right, 1 - low);
    const seam = edge < 0.04 ? 1.16 : edge < 0.09 ? 0.74 : 1;
    const light = seam * (1.06 - 0.2 * low);
    const rough = 1 + 0.06 * grain(x, y, n) + 0.08 * blotch([right, low, n], 0.3);
    const i = (y * info.width + x) * 3;
    for (let c = 0; c < 3; c++) out[i + c] = Math.min(255, (colour[c] ?? 0) * light * rough);
  }
}

const { width, height } = info;
texture
  .setImage(
    await sharp(out, { raw: { width, height, channels: 3 } })
      .jpeg({ quality: 92 })
      .toBuffer(),
  )
  .setMimeType("image/jpeg");
await io.write(target, document);
