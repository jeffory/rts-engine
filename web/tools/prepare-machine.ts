/**
 * Puts a machine together from generated GLBs that were cut into parts. Each
 * thing that moves becomes a mesh of its own by name, and all share one picture.
 *
 * usage: prepare-machine.ts <out.glb> <recipe.json>
 */

import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Document, type vec3 } from "@gltf-transform/core";
import { atlas } from "./atlas.ts";
import { type Coat, coated } from "./coat.ts";
import { type Copy, copied, cut, type Plane } from "./cuts.ts";
import {
  type Box,
  Corners,
  inWorld,
  io,
  type Part,
  part,
  pictured,
  simpler,
} from "./model-parts.ts";
import { type Finer, repainted } from "./repaint.ts";
import {
  type Beam,
  type Belt,
  type Blades,
  beam,
  belt,
  blades,
  type Picks,
  type Plate,
  picks,
  plate,
  type Rod,
  rod,
  type Turned,
  turned,
} from "./shapes.ts";

interface Recipe {
  models: Record<string, Model>;
  /** How many of the largest pictures are next to each other. */
  columns: number;
  /** As in `prepare-things.ts`. */
  seams?: number;
  pieces: readonly Piece[];
  /** What is not taken from a model, and the picture that has its surfaces. */
  shapes?: { sheet: string; pixels: number; all: readonly Exact[] };
}

/** The names of the runs of a belt go on from `first`, and its frame is part of the hull. */
type Exact =
  | ({ shape: "turned"; part: string } & Turned)
  | ({ shape: "picks"; part: string } & Picks)
  | ({ shape: "beam"; part: string } & Beam)
  | ({ shape: "plate"; part: string } & Plate)
  | ({ shape: "rod"; part: string } & Rod)
  | ({ shape: "blades"; part: string } & Blades)
  | ({ shape: "belt"; first: number } & Belt);

/**
 * Files next to the recipe which lie on top of each other: the simple version of
 * a whole model, and the detailed one that was cut into parts. The first has no
 * gaps where parts meet, and the second tells what each of its triangles belongs to.
 */
interface Model {
  whole: string;
  /** Whether that is the detailed one, for want of a simple version. See `repaint.ts`. */
  detailed?: true;
  cut?: string;
  /** Degrees to turn it until it faces -z. */
  turn: number;
  /** What in the file is one metre long, and how much broader than that it gets. */
  scale: number;
  broad?: number;
  /** In the file, once turned: what comes to stand on the ground in the middle. */
  origin: vec3;
  /** See `atlas.ts`. */
  lighter?: number;
}

interface Piece {
  /** What it belongs to in the game. */
  part: string;
  model: string;
  /** The names of its meshes in the file that was cut, or everything. */
  from?: readonly string[];
  triangles: number;
  /** Of a detailed model. See `repaint.ts`. */
  finer?: Finer;
  /** The side of its picture. */
  pixels: number;
  /** What faces down is left out below this height, in metres, as nobody ever sees it. */
  bare?: number;
  /** Only what is further back than this, in metres, or further ahead. */
  behind?: number;
  ahead?: number;
  /** Only what is higher than this. */
  above?: number;
  /** Only what is in one of these boxes, from corner to corner in metres... */
  within?: readonly Box[];
  /** ...and in none of these. */
  outside?: readonly Box[];
  /** What is further to a side than the first and higher than the second of these is left out. */
  without?: readonly (readonly [side: number, height: number])[];
  /** Only what is on this side of the middle is taken, and the other side is the same. */
  twice?: "left" | "right";
  /** Compared to how it was made, around its own middle: across, up and along. */
  size?: vec3;
  /** Then it is moved by so many metres. */
  moved?: vec3;
  /** Then it is cut off exactly at these planes. */
  cuts?: readonly Plane[];
  /** It is there so many times, and `part` is not used. */
  copies?: readonly Copy[];
  /** What of it gets another colour. */
  coat?: Coat;
}

/** Steeper than this towards the ground counts as facing down. */
const DOWN = -0.6;
/** So much more of a half is made simpler, and then cut off exactly in the middle. */
const OVERLAP_M = 0.3;

const [target, source] = process.argv.slice(2);
if (!target || !source) throw new Error("see the usage in this file");
const { models, columns, seams, pieces, shapes } = JSON.parse(
  readFileSync(source, "utf8"),
) as Recipe;
const beside = (file = "") => resolve(dirname(source), file);

const owners = new Map<string, Owner>();
const pictures: { from: string; picture: Uint8Array; side: number; lighter?: number }[] = [];
const made: { part: string; shape: Part; picture: number }[] = [];
for (const piece of pieces) {
  const model = models[piece.model];
  if (!model) throw new Error(`there is no model called ${piece.model}`);
  const belongs =
    owners.get(piece.model) ?? (model.cut ? await ownersIn(beside(model.cut)) : () => "");
  owners.set(piece.model, belongs);
  const file = beside(model.whole);
  const found = await taken(piece, model, file, belongs);
  const shape = piece.twice ? doubled(found, piece.twice === "right" ? 1 : -1) : found;
  // Whatever is painted anew has a picture of its own.
  const from = model.detailed ? `${file} ${made.length}` : file;
  let picture = pictures.findIndex((known) => known.from === from);
  if (picture < 0) {
    const { lighter } = model;
    const own = { from, picture: shape.picture, side: piece.pixels };
    picture = pictures.push({ ...own, ...(lighter && { lighter }) }) - 1;
  }
  arrange(shape, model.broad ?? 1, piece);
  const own = pictures[picture];
  if (own && piece.coat) own.picture = await coated(shape, piece.coat, model.lighter);
  const { cuts, copies } = piece;
  const rest = cuts ? simpler(cut(shape, cuts), piece.triangles, seams) : shape;
  if (!copies) made.push({ part: piece.part, shape: rest, picture });
  for (const copy of copies ?? []) {
    made.push({ part: copy.part, shape: copied(rest, copy), picture });
  }
}
if (shapes) {
  const sheet = new Uint8Array(readFileSync(beside(shapes.sheet)));
  const picture = pictures.push({ from: shapes.sheet, picture: sheet, side: shapes.pixels }) - 1;
  const add = (part: string, shape: Omit<Part, "picture">): void => {
    made.push({ part, shape: { ...shape, picture: sheet }, picture });
  };
  for (const exact of shapes.all) {
    if (exact.shape === "turned") add(exact.part, turned(exact));
    else if (exact.shape === "picks") add(exact.part, picks(exact));
    else if (exact.shape === "beam") add(exact.part, beam(exact));
    else if (exact.shape === "plate") add(exact.part, plate(exact));
    else if (exact.shape === "rod") add(exact.part, rod(exact));
    else if (exact.shape === "blades") add(exact.part, blades(exact));
    else {
      const { runs, frames } = belt(exact);
      for (const frame of frames) add("hull", frame);
      for (const [i, run] of runs.entries()) add(`track ${exact.first + i}`, run);
    }
  }
}

const { image, spots, width, height } = await atlas(pictures, columns);
const sheet = shapes && spots[pictures.length - 1];
if (sheet) console.log(`the sheet is at ${sheet.left * width}, ${sheet.top * height}`);
const all = new Map<string, Corners>();
for (const { part, shape, picture } of made) {
  const corners = all.get(part) ?? new Corners();
  all.set(part, corners);
  corners.add(shape, spots[picture] ?? { left: 0, top: 0, across: 1, down: 1 });
}
const document = new Document();
const material = pictured(document, image);
let sum = 0;
for (const [name, corners] of all) {
  corners.write(document, material, name);
  sum += corners.triangles;
  console.log(`${name}: ${corners.triangles} triangles, ${corners.points} points`);
}
console.log(`${target}: ${sum} triangles, a picture of ${width} x ${height}`);
await io.write(target, document);

async function taken(piece: Piece, model: Model, file: string, belongs: Owner): Promise<Part> {
  const { from, bare = -Infinity, behind = -Infinity, ahead = Infinity, twice } = piece;
  const { above = -Infinity, without = [], within, outside = [] } = piece;
  const { turn, scale, origin } = model;
  const facing = (turn * Math.PI) / 180;
  const inOne = (boxes: readonly Box[], at: vec3) =>
    boxes.some(([low, high]) => at.every((v, k) => v >= (low[k] ?? 0) && v <= (high[k] ?? 0)));
  const wanted = (x: number, y: number, z: number, up: number) => {
    const height = (y - origin[1]) * scale;
    if (height < above || (up < DOWN && height < bare)) return false;
    const along = (z * Math.cos(facing) - x * Math.sin(facing) - origin[2]) * scale;
    if (along < behind || along > ahead) return false;
    const across = (x * Math.cos(facing) + z * Math.sin(facing) - origin[0]) * scale;
    const at: vec3 = [across * (model.broad ?? 1), height, along];
    if ((within && !inOne(within, at)) || inOne(outside, at)) return false;
    const out = Math.abs(across) * (model.broad ?? 1);
    if (without.some(([side, high]) => out > side && height > high)) return false;
    if (twice && (twice === "right" ? across : -across) < -OVERLAP_M) return false;
    return !from || from.includes(belongs(x, y, z));
  };
  const place = () => ({ scale, broad: 1, origin, to: [0, 0, 0] as vec3 });
  // Of so many, the colours are still where they were.
  const most = model.detailed ? 150_000 : piece.cuts ? Infinity : piece.triangles;
  const found = await part(file, turn, most, place, seams, undefined, wanted);
  return model.detailed ? repainted(found, piece.triangles, piece.pixels, piece.finer) : found;
}

/** The name of the mesh that is at some place in a file. */
type Owner = (x: number, y: number, z: number) => string;

async function ownersIn(file: string): Promise<Owner> {
  const places: number[] = [];
  const names: string[] = [];
  for (const node of (await io.read(file)).getRoot().listNodes()) {
    const points = node.getMesh()?.listPrimitives()[0]?.getAttribute("POSITION");
    if (!points) continue;
    const matrix = node.getWorldMatrix();
    for (let i = 0; i < points.getCount(); i++) {
      places.push(...inWorld(matrix, points.getElement(i, [0, 0, 0])));
      names.push(node.getName());
    }
  }
  const at = Float32Array.from(places);
  // Each piece asks again about all triangles of a model.
  const known = new Map<string, string>();
  return (x, y, z) => {
    const place = `${x} ${y} ${z}`;
    const before = known.get(place);
    if (before !== undefined) return before;
    let [nearest, least] = [0, Number.POSITIVE_INFINITY];
    for (let i = 0; i < at.length; i += 3) {
      const [dx, dy, dz] = [(at[i] ?? 0) - x, (at[i + 1] ?? 0) - y, (at[i + 2] ?? 0) - z];
      const off = dx * dx + dy * dy + dz * dz;
      if (off < least) [nearest, least] = [i / 3, off];
    }
    const name = names[nearest] ?? "";
    known.set(place, name);
    return name;
  };
}

/** Gives a piece its size and its place. */
function arrange({ position, index }: Part, broad: number, { size, moved }: Piece): void {
  for (let i = 0; i < position.length; i += 3) position[i] = (position[i] ?? 0) * broad;
  const { low, high } = reach(position, index);
  for (let i = 0; i < position.length; i++) {
    const axis = i % 3;
    const middle = ((low[axis] ?? 0) + (high[axis] ?? 0)) / 2;
    const off = ((position[i] ?? 0) - middle) * (size?.[axis] ?? 1);
    position[i] = middle + off + (moved?.[axis] ?? 0);
  }
}

/** Only of the points that are in use. */
function reach(position: Float32Array, index: Uint32Array): { low: vec3; high: vec3 } {
  const low: vec3 = [Infinity, Infinity, Infinity];
  const high: vec3 = [-Infinity, -Infinity, -Infinity];
  for (const point of index) {
    for (let axis = 0; axis < 3; axis++) {
      const at = position[point * 3 + axis] ?? 0;
      low[axis] = Math.min(low[axis] ?? 0, at);
      high[axis] = Math.max(high[axis] ?? 0, at);
    }
  }
  return { low, high };
}

/** Cuts off what is on the other `side` of the middle, and puts the same there again. */
function doubled({ position, uvs, index, picture }: Part, side: 1 | -1): Part {
  type Corner = { at: vec3; uv: [number, number] };
  const corners: Corner[] = [];
  const corner = (i: number): Corner => ({
    at: [...position.subarray(i * 3, i * 3 + 3)] as vec3,
    uv: [uvs[i * 2] ?? 0, uvs[i * 2 + 1] ?? 0],
  });
  const between = (a: Corner, b: Corner): Corner => {
    const t = a.at[0] / (a.at[0] - b.at[0]);
    const mix = (from: number, to: number) => from + (to - from) * t;
    return {
      at: [0, mix(a.at[1], b.at[1]), mix(a.at[2], b.at[2])],
      uv: [mix(a.uv[0], b.uv[0]), mix(a.uv[1], b.uv[1])],
    };
  };
  for (let t = 0; t < index.length; t += 3) {
    const all = [0, 1, 2].map((k) => corner(index[t + k] ?? 0));
    const kept = all.flatMap((a, k) => {
      const b = all[(k + 1) % 3] as Corner;
      const crosses = a.at[0] * b.at[0] < 0;
      return [...(a.at[0] * side >= 0 ? [a] : []), ...(crosses ? [between(a, b)] : [])];
    });
    for (let k = 2; k < kept.length; k++) {
      const [a, b, c] = [kept[0], kept[k - 1], kept[k]] as [Corner, Corner, Corner];
      const over = ({ at: [x, y, z], uv }: Corner): Corner => ({ at: [-x, y, z], uv });
      corners.push(a, b, c, over(a), over(c), over(b));
    }
  }
  return {
    position: Float32Array.from(corners.flatMap(({ at }) => at)),
    uvs: Float32Array.from(corners.flatMap(({ uv }) => uv)),
    index: Uint32Array.from(corners.keys()),
    picture,
  };
}
