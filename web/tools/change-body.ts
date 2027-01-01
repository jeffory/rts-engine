/**
 * Gives the weapon of one soldier to the body of another. Both are laid out the
 * same: whoever carries it stands at the origin, the weapon hangs ahead of them,
 * and its picture is at the top right. What hangs still further ahead is left out.
 *
 * usage: change-body.ts <body.glb> <weapon.glb> <out.glb>
 */

import type { Primitive } from "@gltf-transform/core";
import sharp from "sharp";
import { io } from "./model-parts.ts";

/** The body is behind the first, and the weapon between the two. */
const [WEAPON_Z, TOOL_Z] = [-0.9, -2.48];
const SEMANTICS = ["POSITION", "NORMAL", "TEXCOORD_0"] as const;

const [body, weapon, target] = process.argv.slice(2);
if (!body || !weapon || !target) {
  throw new Error("usage: change-body.ts <body.glb> <weapon.glb> <out.glb>");
}

async function read(file: string) {
  const document = await io.read(file);
  const primitive = document.getRoot().listMeshes()[0]?.listPrimitives()[0];
  const texture = primitive?.getMaterial()?.getBaseColorTexture();
  const picture = texture?.getImage();
  if (!primitive || !texture || !picture) throw new Error(`${file}: no mesh with a picture`);
  return { document, primitive, texture, picture };
}

/** The triangles that lie between two places, and the points they need. */
function between(primitive: Primitive, from: number, to: number) {
  const [points, faces] = [primitive.getAttribute("POSITION"), primitive.getIndices()];
  const numbers = new Map<number, number>();
  const index: number[] = [];
  for (let i = 0; i < (faces?.getCount() ?? 0); i++) {
    const point = faces?.getScalar(i) ?? 0;
    const first = faces?.getScalar(i - (i % 3)) ?? 0;
    const z = points?.getElement(first, [0, 0, 0])[2] ?? 0;
    if (z < from || z >= to) continue;
    if (!numbers.has(point)) numbers.set(point, numbers.size);
    index.push(numbers.get(point) ?? 0);
  }
  const values = SEMANTICS.map((name) =>
    [...numbers.keys()].flatMap((i) => primitive.getAttribute(name)?.getElement(i, []) ?? []),
  );
  return { index, values, count: numbers.size };
}

const [who, what] = [await read(body), await read(weapon)];
const parts = [
  between(who.primitive, WEAPON_Z, Number.POSITIVE_INFINITY),
  between(what.primitive, TOOL_Z, WEAPON_Z),
] as const;
SEMANTICS.forEach((name, k) => {
  const all = Float32Array.from(parts.flatMap(({ values }) => values[k] ?? []));
  who.primitive.getAttribute(name)?.setArray(all);
});
const index = [...parts[0].index, ...parts[1].index.map((i) => i + parts[0].count)];
who.primitive.getIndices()?.setArray(Uint16Array.from(index));

/** Where the weapon is in a picture, however large that is. */
async function cornerOf(picture: Uint8Array) {
  const { width = 0, height = 0 } = await sharp(picture).metadata();
  return { left: (width * 2) / 3, top: 0, width: width / 3, height: height / 2 };
}
const corner = await cornerOf(who.picture);
const input = await sharp(what.picture)
  .extract(await cornerOf(what.picture))
  .resize(corner.width, corner.height)
  .toBuffer();
who.texture
  .setImage(
    await sharp(who.picture)
      .composite([{ input, left: corner.left, top: corner.top }])
      .jpeg({ quality: 95 })
      .toBuffer(),
  )
  .setMimeType("image/jpeg");
await io.write(target, who.document);
