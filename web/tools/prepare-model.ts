/**
 * Turns a generated GLB into one the game can load: few triangles, proper
 * normals, one small texture, standing on the ground at its real size and
 * facing north (-z).
 *
 * usage: prepare-model.ts <in.glb> <out.glb> --height METRES --triangles N
 *        [--turn DEGREES] [--texture PIXELS] [--broad TIMES]
 *        [--item <in.glb>,METRES,TRIANGLES,DEGREES[,TIMES]]...
 *
 * `--broad` makes it wider and deeper, but no taller. Real proportions look thin
 * from far above.
 *
 * An item is what a soldier carries, as a model of its own: its file, how long
 * it is, how many triangles it gets, how far it is turned, and how much thicker it
 * gets but not longer. It hangs in the
 * air in front of the body, at `ITEM_AHEAD_M`, where the rig finds it. A second
 * one hangs in front of the first.
 */

import { parseArgs } from "node:util";
import { Document } from "@gltf-transform/core";
import sharp from "sharp";
import { Corners, io, type Part, part, pictured } from "./model-parts.ts";

/** From the middle of the body to the back end of the item, which is at x = 0. */
const ITEM_AHEAD_M = 1;
/** From there to the back end of the next. */
const NEXT_ITEM_M = 1.5;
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
  const [file = "", ...numbers] = all.split(",");
  const [length = 0, triangles = 0, turn = 0, thicker = 1] = numbers.map(Number);
  return { file, length, triangles, turn, thicker };
});
if (items.some(({ length, triangles }) => !(length > 0 && triangles > 0))) {
  throw new Error("an item is given as <in.glb>,METRES,TRIANGLES,DEGREES[,TIMES]");
}
if (items.length > MOST_ITEMS) throw new Error(`no more than ${MOST_ITEMS} items`);

const parts = [
  await part(source, Number(values.turn), triangles, ([low, high]) => ({
    scale: height / (high[1] - low[1]),
    broad: Number(values.broad),
    origin: [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2],
    to: [0, 0, 0],
  })),
];
for (const [i, { file, length, triangles, turn, thicker }] of items.entries()) {
  const item = await part(file, turn, triangles, ([low, high]) => ({
    scale: length / (high[2] - low[2]),
    broad: 1,
    origin: [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, high[2]],
    to: [0, ITEM_UP_M, -ITEM_AHEAD_M - i * NEXT_ITEM_M],
  }));
  const { position } = item;
  for (let k = 0; k < position.length; k += 3) {
    position[k] = (position[k] ?? 0) * thicker;
    position[k + 1] = ITEM_UP_M + ((position[k + 1] ?? 0) - ITEM_UP_M) * thicker;
  }
  parts.push(item);
}
await write(parts);

async function write(parts: readonly Part[]): Promise<void> {
  const { image, spots } = await atlas(parts);
  const corners = new Corners();
  parts.forEach((part, i) => {
    corners.add(part, spots[i] ?? { left: 0, top: 0, across: 1, down: 1 });
  });
  const document = new Document();
  corners.write(document, pictured(document, image));
  await io.write(target ?? "", document);
  console.log(`${target}: ${corners.triangles} triangles, ${corners.points} points`);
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
