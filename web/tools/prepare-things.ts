/**
 * Joins generated GLBs into one that the game can load: small things that share
 * one picture, each a mesh of its own by name. They stand on the ground around
 * their middle, at their real size.
 *
 * usage: prepare-things.ts <out.glb> [--texture PIXELS]
 *        NAME=<in.glb>,HEIGHT_M,TRIANGLES,DEGREES...
 *
 * `--texture` is the side of the picture of each of them.
 */

import { parseArgs } from "node:util";
import { Document } from "@gltf-transform/core";
import sharp from "sharp";
import { Corners, io, part, pictured } from "./model-parts.ts";

/** Next to each other in the picture for all. */
const COLUMNS = 3;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { texture: { type: "string", default: "384" } },
});
const [target, ...rest] = positionals;
const side = Number(values.texture);
const things = rest.map((all) => {
  const [name = "", more = ""] = all.split("=");
  const [file = "", height, triangles, turn = "0"] = more.split(",");
  return { name, file, height: Number(height), most: Number(triangles), turn: Number(turn) };
});
if (!target || !(side > 0) || things.length === 0) throw new Error("see the usage in this file");
if (things.some(({ name, height, most }) => !name || !(height > 0 && most > 0))) {
  throw new Error("a thing is given as NAME=<in.glb>,HEIGHT_M,TRIANGLES,DEGREES");
}

const parts = await Promise.all(
  things.map(({ file, height, most, turn }) =>
    part(file, turn, most, ([low, high]) => ({
      scale: height / (high[1] - low[1]),
      broad: 1,
      origin: [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2],
      to: [0, 0, 0],
    })),
  ),
);
const [across, down] = [
  Math.min(COLUMNS, parts.length),
  Math.ceil(parts.length / COLUMNS),
] as const;
const spotOf = (i: number) => [i % COLUMNS, Math.floor(i / COLUMNS)] as const;
const pictures = await Promise.all(
  parts.map(async ({ picture }, i) => {
    const [column, row] = spotOf(i);
    const input = await sharp(picture).resize(side, side).png().toBuffer();
    return { input, left: column * side, top: row * side };
  }),
);
const empty = {
  width: across * side,
  height: down * side,
  channels: 3,
  background: "#555",
} as const;
const image = await sharp({ create: empty }).composite(pictures).jpeg({ quality: 88 }).toBuffer();
const document = new Document();
const material = pictured(document, image);
parts.forEach((part, i) => {
  const [column, row] = spotOf(i);
  const corners = new Corners();
  corners.add(part, {
    left: column / across,
    top: row / down,
    across: 1 / across,
    down: 1 / down,
  });
  const name = things[i]?.name ?? "";
  corners.write(document, material, name);
  const size = [0, 1, 2].map((axis) => {
    const all = part.position.filter((_, k) => k % 3 === axis);
    const [low, high] = [
      all.reduce((a, b) => Math.min(a, b)),
      all.reduce((a, b) => Math.max(a, b)),
    ];
    return (high - low).toFixed(2);
  });
  console.log(`${name}: ${corners.triangles} triangles, ${size.join(" x ")} m`);
});
await io.write(target, document);
