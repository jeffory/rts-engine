/**
 * Joins generated GLBs into one that the game can load: small things that share
 * one picture, each a mesh of its own by name. They stand on the ground around
 * their middle, at their real size.
 *
 * usage: prepare-things.ts <out.glb> [--texture PIXELS] [--columns N] [--seams N]
 *        NAME=<in.glb>,HEIGHT_M,TRIANGLES,DEGREES[,PIXELS]...
 *        [NAME=<in.png>,PIXELS]...
 *
 * A picture by itself only gets a place, which is printed. Shapes that are made
 * in code take their surface from there. New ones belong at the end, or all the
 * places after them change.
 *
 * `--texture` is the side of the picture of each of them that does not have its
 * own. Such a side has to fit into the largest one a whole number of times.
 * `--columns` is how many of the largest are next to each other. With more for
 * `--seams`, smooth things of one colour do not get stripes of another one.
 */

import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { Document } from "@gltf-transform/core";
import { atlas } from "./atlas.ts";
import { Corners, io, part, pictured } from "./model-parts.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    texture: { type: "string", default: "384" },
    columns: { type: "string", default: "3" },
    seams: { type: "string", default: "0.5" },
  },
});
const [target, ...rest] = positionals;
const things = rest.map((all) => {
  const [name = "", more = ""] = all.split("=");
  const flat = /\.png,/.test(more);
  const [file = "", ...numbers] = more.split(",");
  const [height, triangles, turn = "0", side = values.texture] = flat
    ? ["1", "1", "0", numbers[0]]
    : numbers;
  const [most, pixels] = [Number(triangles), Number(side)];
  return { name, file, flat, height: Number(height), most, turn: Number(turn), side: pixels };
});
if (!target || things.length === 0) throw new Error("see the usage in this file");
if (things.some(({ name, height, most, side }) => !name || !(height > 0 && most > 0 && side > 0))) {
  throw new Error("a thing is given as NAME=<in.glb>,HEIGHT_M,TRIANGLES,DEGREES[,PIXELS]");
}

const parts = await Promise.all(
  things.map(({ file, flat, height, most, turn }) =>
    flat
      ? undefined
      : part(
          file,
          turn,
          most,
          ([low, high]) => ({
            scale: height / (high[1] - low[1]),
            broad: 1,
            origin: [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2],
            to: [0, 0, 0],
          }),
          Number(values.seams),
        ),
  ),
);
const { image, spots, width, height } = await atlas(
  await Promise.all(
    things.map(async ({ file, side }, i) => {
      return { picture: parts[i]?.picture ?? (await readFile(file)), side };
    }),
  ),
  Number(values.columns),
);
const document = new Document();
const material = pictured(document, image);
parts.forEach((part, i) => {
  const name = things[i]?.name ?? "";
  const spot = spots[i] ?? { left: 0, top: 0, across: 1, down: 1 };
  if (!part) {
    console.log(`${name}: at ${spot.left * width}, ${spot.top * height} of ${width} x ${height}`);
    return;
  }
  const corners = new Corners();
  corners.add(part, spot);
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
