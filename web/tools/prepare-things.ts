/**
 * Joins generated GLBs into one that the game can load: small things that share
 * one picture, each a mesh of its own by name. They stand on the ground around
 * their middle, at their real size.
 *
 * usage: prepare-things.ts <out.glb> [--texture PIXELS] [--columns N] [--seams N]
 *        NAME=<in.glb>,HEIGHT_M,TRIANGLES,DEGREES[,PIXELS]...
 *
 * `--texture` is the side of the picture of each of them that does not have its
 * own. Such a side has to fit into the largest one a whole number of times.
 * `--columns` is how many of the largest are next to each other. With more for
 * `--seams`, smooth things of one colour do not get stripes of another one.
 */

import { parseArgs } from "node:util";
import { Document } from "@gltf-transform/core";
import sharp from "sharp";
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
  const [file = "", height, triangles, turn = "0", side = values.texture] = more.split(",");
  const [most, pixels] = [Number(triangles), Number(side)];
  return { name, file, height: Number(height), most, turn: Number(turn), side: pixels };
});
if (!target || things.length === 0) throw new Error("see the usage in this file");
if (things.some(({ name, height, most, side }) => !name || !(height > 0 && most > 0 && side > 0))) {
  throw new Error("a thing is given as NAME=<in.glb>,HEIGHT_M,TRIANGLES,DEGREES[,PIXELS]");
}

const parts = await Promise.all(
  things.map(({ file, height, most, turn }) =>
    part(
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
const { spots, width, height } = laidOut(things.map(({ side }) => side));
const pictures = await Promise.all(
  parts.map(async ({ picture }, i) => {
    const { left, top, side } = spots[i] ?? { left: 0, top: 0, side: 1 };
    return { input: await sharp(picture).resize(side, side).png().toBuffer(), left, top };
  }),
);
const empty = { width, height, channels: 3, background: "#555" } as const;
const image = await sharp({ create: empty }).composite(pictures).jpeg({ quality: 88 }).toBuffer();
const document = new Document();
const material = pictured(document, image);
parts.forEach((part, i) => {
  const { left, top, side } = spots[i] ?? { left: 0, top: 0, side: 1 };
  const corners = new Corners();
  corners.add(part, {
    left: left / width,
    top: top / height,
    across: side / width,
    down: side / height,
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

/** Finds a place for each picture, in rows and in the order that they come in. */
function laidOut(sides: readonly number[]) {
  const [unit, most] = [Math.min(...sides), Math.max(...sides)];
  const columns = Math.min(Number(values.columns), sides.length) * (most / unit);
  const taken = new Set<string>();
  const spots = sides.map((side) => {
    const cells = side / unit;
    const all = Array.from({ length: cells * cells }, (_, i) => [i % cells, Math.floor(i / cells)]);
    for (let at = 0; ; at++) {
      const [x, y] = [at % columns, Math.floor(at / columns)];
      const own = all.map(([dx = 0, dy = 0]) => [x + dx, y + dy] as const);
      if (own.some(([x, y]) => x >= columns || taken.has(`${x} ${y}`))) continue;
      for (const [x, y] of own) taken.add(`${x} ${y}`);
      return { left: x * unit, top: y * unit, side };
    }
  });
  const height = Math.max(...spots.map(({ top, side }) => top + side));
  return { spots, width: columns * unit, height };
}
