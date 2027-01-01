/**
 * What soldiers have on their backs and belts, so that no two beside each other look
 * the same. All of it is part of the one model. A soldier wears some pieces, and the
 * shader leaves out the others.
 */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { piecesOf } from "../joints.ts";
import { HEAD, PELVIS, TORSO } from "./rig.ts";

/** An engineer has nothing else that is so high. */
const OVER_HELMET_M = 2.05;

/** Each is one bit, so that one number says what somebody wears. */
const [PACK, MAT, RADIO, LARGE, GOGGLES, POUCHES, SATCHEL] = [1, 2, 4, 8, 16, 32, 64] as const;
const ROCKETS = 128;
/** The rocket in the launcher, which is not there while that is empty. */
export const LOADED = 256;
/** The planks of an engineer, from left to right. */
const [LEFT, MIDDLE, RIGHT] = [1, 2, 4] as const;
/** By turns. Whoever stand beside each other have numbers that follow on each other. */
const SETS = {
  squad: [
    PACK | MAT | POUCHES,
    RADIO | POUCHES,
    PACK | GOGGLES,
    LARGE | POUCHES,
    SATCHEL | POUCHES | GOGGLES,
    PACK | MAT,
    PACK | POUCHES | GOGGLES,
    LARGE | MAT,
  ],
  /** For whoever has the launcher, and for those who carry its rockets. */
  launcher: [
    LOADED | PACK | POUCHES | GOGGLES,
    LOADED | PACK | MAT | POUCHES,
    LOADED | PACK | POUCHES,
  ],
  rockets: [ROCKETS | POUCHES, ROCKETS | MAT | POUCHES, ROCKETS | POUCHES | GOGGLES],
  planks: [LEFT | MIDDLE | RIGHT, LEFT | RIGHT, MIDDLE | RIGHT, LEFT | MIDDLE],
} as const;
export type Kit = keyof typeof SETS;

/** What somebody with this number wears. */
export const wornBy = (id: number, kit: Kit): number => SETS[kit][id % SETS[kit].length] ?? 0;

/** How far each reaches past the back, in metres. */
const DEEP = [
  [PACK, 0.2],
  [MAT, 0.09],
  [RADIO, 0.14],
  [LARGE, 0.23],
  [ROCKETS, 0.17],
] as const;
/** How far everything that somebody wears does. */
export const depthOf = (wears: number): number =>
  Math.max(0, ...DEEP.map(([bit, deep]) => (wears & bit ? deep : 0)));

/** `tools/uniform.ts` paints these in the free corner of the picture, in this order. */
export const STUFFS = ["canvas", "mat", "leather", "metal", "rocket", "tip"] as const;
export const [ACROSS, DOWN] = [3, 2];
type Stuff = (typeof STUFFS)[number];
type Spot = readonly [x: number, y: number, z: number];
type Ends = readonly [low: number, high: number];

/** Where a stuff is in the picture: in rows of three, in its lower right corner. */
function onPicture(stuff: Stuff, across: number, down: number): [number, number] {
  const n = STUFFS.indexOf(stuff);
  const [right, low] = [((n % ACROSS) + across) / ACROSS, (Math.floor(n / ACROSS) + down) / DOWN];
  return [(2 + right) / 3, (1 + low) / 2];
}

/** The corners of a face on its stuff. */
const FLAT = [
  [0.04, 0.96],
  [0.96, 0.96],
  [0.96, 0.04],
  [0.04, 0.04],
] as const;
const ROUND = 8;

/** Flat faces, each with a picture of its own. */
class Pieces {
  readonly #position: number[] = [];
  readonly #normal: number[] = [];
  readonly #uv: number[] = [];
  readonly #bones: number[] = [];
  readonly #kit: number[] = [];

  /** Corners against the clock, seen from outside. */
  #face(corners: readonly Spot[], stuff: Stuff, bone: number, bit: number): void {
    const [a, b, c] = corners.map((corner) => new THREE.Vector3(...corner));
    if (!a || !b || !c) return;
    const normal = b.sub(a).cross(c.sub(a)).normalize();
    for (const k of corners.length === 4 ? [0, 1, 2, 0, 2, 3] : [0, 1, 2]) {
      const [across, down] = FLAT[k] ?? FLAT[0];
      this.#position.push(...(corners[k] as Spot));
      this.#normal.push(normal.x, normal.y, normal.z);
      this.#uv.push(...onPicture(stuff, across, down));
      this.#bones.push(bone, 0, 0, 0);
      this.#kit.push(bit);
    }
  }

  /** `top` is how much narrower it is up there. Its front lies against the body. */
  box(bit: number, bone: number, stuff: Stuff, size: Spot, [x, y, z]: Spot, top = 1): void {
    const [w, h, d] = [size[0] / 2, size[1] / 2, size[2] / 2];
    const at = (right: number, up: number, back: number): Spot => {
      const narrow = up > 0 ? top : 1;
      return [x + right * w * narrow, y + up * h, z + (back > 0 ? d * (2 * narrow - 1) : -d)];
    };
    const faces = [
      [at(-1, -1, 1), at(1, -1, 1), at(1, 1, 1), at(-1, 1, 1)],
      [at(1, -1, -1), at(-1, -1, -1), at(-1, 1, -1), at(1, 1, -1)],
      [at(1, -1, 1), at(1, -1, -1), at(1, 1, -1), at(1, 1, 1)],
      [at(-1, -1, -1), at(-1, -1, 1), at(-1, 1, 1), at(-1, 1, -1)],
      [at(-1, 1, 1), at(1, 1, 1), at(1, 1, -1), at(-1, 1, -1)],
      [at(-1, -1, -1), at(1, -1, -1), at(1, -1, 1), at(-1, -1, 1)],
    ];
    for (const face of faces) this.#face(face, stuff, bone, bit);
  }

  /** Something rolled up, from one side to the other. */
  roll(bit: number, bone: number, wide: number, thick: number, [x, y, z]: Spot): void {
    const ring = (side: number, k: number): Spot => {
      const turn = ((k + 0.5) / ROUND) * 2 * Math.PI;
      return [x + side, y + (thick / 2) * Math.cos(turn), z + (thick / 2) * Math.sin(turn)];
    };
    const [left, right] = [-wide / 2, wide / 2];
    for (let k = 0; k < ROUND; k++) {
      const around = [ring(left, k + 1), ring(right, k + 1), ring(right, k), ring(left, k)];
      this.#face(around, "mat", bone, bit);
      this.#face([ring(right, k), ring(right, k + 1), [x + right, y, z]], "leather", bone, bit);
      this.#face([ring(left, k + 1), ring(left, k), [x + left, y, z]], "leather", bone, bit);
    }
  }

  /** Something round that stands upright, and is as wide as this at its bottom and its top. */
  post(bit: number, bone: number, stuff: Stuff, [low, high]: Ends, [x, y, z]: Spot, tall: number) {
    const ring = (wide: number, up: number, k: number): Spot => {
      const turn = (k / ROUND) * 2 * Math.PI;
      return [x + (wide / 2) * Math.cos(turn), y + up, z + (wide / 2) * Math.sin(turn)];
    };
    for (let k = 0; k < ROUND; k++) {
      const [first, next] = [ring(low, 0, k), ring(low, 0, k + 1)];
      const over = [ring(high, tall, k), ring(high, tall, k + 1)] as const;
      this.#face(high > 0 ? [next, first, ...over] : [next, first, over[0]], stuff, bone, bit);
      this.#face([first, next, [x, y, z]], stuff, bone, bit);
    }
  }

  /** A flat strap that lies on the back, from the top down and from right to left. */
  band(bit: number, bone: number, stuff: Stuff, wide: number, along: readonly Spot[]): void {
    const edges = along.map(([x, y, z], i) => {
      const [fromX, fromY] = along[i - 1] ?? [x, y];
      const [toX, toY] = along[i + 1] ?? [x, y];
      const long = Math.hypot(toX - fromX, toY - fromY) / (wide / 2);
      const [dx, dy] = [(fromY - toY) / long, (toX - fromX) / long];
      return { right: [x + dx, y + dy, z] as Spot, left: [x - dx, y - dy, z] as Spot };
    });
    edges.slice(1).forEach((low, i) => {
      const high = edges[i];
      if (high) this.#face([low.left, low.right, high.right, high.left], stuff, bone, bit);
    });
  }

  geometry(): THREE.BufferGeometry {
    const all = new THREE.BufferGeometry();
    const attach = (name: string, numbers: readonly number[], each: number) =>
      all.setAttribute(name, new THREE.Float32BufferAttribute(numbers, each));
    attach("position", this.#position, 3);
    attach("normal", this.#normal, 3);
    attach("uv", this.#uv, 2);
    attach("boneIds", this.#bones, 4);
    // One bone carries all of it.
    const shares = this.#bones.map((_, i) => (i % 4 === 0 ? 1 : 0));
    attach("boneShares", shares, 4);
    attach("kit", this.#kit, 1);
    return all.setIndex(this.#kit.map((_, i) => i));
  }
}

/** What the rocket in the launcher is made of is nowhere further back than this. */
const ROCKET_Z = -2.05;

/** In metres, on somebody who stands over the origin and faces -z. */
function pieces(): THREE.BufferGeometry {
  const all = new Pieces();
  // A squared pack with a lid, a pocket, two straps, and a pouch on each side.
  all.box(PACK, TORSO, "canvas", [0.34, 0.38, 0.17], [0, 1.47, 0.31], 0.94);
  all.box(PACK, TORSO, "canvas", [0.37, 0.12, 0.2], [0, 1.64, 0.315], 0.9);
  all.box(PACK, TORSO, "canvas", [0.24, 0.16, 0.06], [0, 1.4, 0.42], 0.9);
  for (const side of [-1, 1]) {
    all.box(PACK, TORSO, "canvas", [0.07, 0.2, 0.12], [side * 0.2, 1.42, 0.3]);
    all.box(PACK, TORSO, "leather", [0.03, 0.3, 0.02], [side * 0.09, 1.55, 0.405]);
  }
  all.roll(MAT, TORSO, 0.46, 0.14, [0, 1.235, 0.27]);

  // A radio with its aerial.
  all.box(RADIO, TORSO, "metal", [0.3, 0.4, 0.14], [0, 1.5, 0.3]);
  all.box(RADIO, TORSO, "canvas", [0.32, 0.16, 0.16], [0, 1.38, 0.305]);
  all.box(RADIO, TORSO, "metal", [0.06, 0.07, 0.06], [0.11, 1.73, 0.3]);
  all.box(RADIO, TORSO, "metal", [0.022, 0.62, 0.022], [0.11, 2.06, 0.3], 0.7);

  // A larger pack, for whoever carries for the others.
  all.box(LARGE, TORSO, "canvas", [0.38, 0.47, 0.2], [0, 1.46, 0.325], 0.88);
  all.box(LARGE, TORSO, "mat", [0.36, 0.08, 0.2], [0, 1.73, 0.32], 0.85);
  all.box(LARGE, TORSO, "canvas", [0.27, 0.18, 0.06], [0, 1.36, 0.45], 0.9);
  for (const side of [-1, 1]) {
    all.box(LARGE, TORSO, "canvas", [0.08, 0.25, 0.14], [side * 0.22, 1.38, 0.31], 0.9);
    all.box(LARGE, TORSO, "leather", [0.03, 0.38, 0.02], [side * 0.1, 1.52, 0.425]);
  }

  // Two rockets with red tips, in a frame with a strap around them.
  for (const x of [-0.085, 0.085]) {
    all.post(ROCKETS, TORSO, "metal", [0.07, 0.1], [x, 1.29, 0.32], 0.06);
    all.post(ROCKETS, TORSO, "rocket", [0.1, 0.1], [x, 1.35, 0.32], 0.5);
    all.post(ROCKETS, TORSO, "tip", [0.1, 0.085], [x, 1.85, 0.32], 0.06);
    all.post(ROCKETS, TORSO, "tip", [0.085, 0], [x, 1.91, 0.32], 0.2);
    all.box(ROCKETS, TORSO, "rocket", [0.16, 0.12, 0.012], [x, 1.4, 0.32], 0.7);
    all.box(ROCKETS, TORSO, "rocket", [0.012, 0.12, 0.16], [x, 1.4, 0.32], 0.7);
  }
  all.box(ROCKETS, TORSO, "canvas", [0.34, 0.1, 0.13], [0, 1.52, 0.3]);
  all.box(ROCKETS, TORSO, "canvas", [0.3, 0.06, 0.16], [0, 1.28, 0.31]);
  all.box(ROCKETS, TORSO, "leather", [0.35, 0.035, 0.14], [0, 1.68, 0.305]);

  // Goggles that are pushed up.
  all.box(GOGGLES, HEAD, "leather", [0.24, 0.06, 0.05], [0, 2.005, -0.15], 0.95);
  for (const side of [-1, 1]) {
    all.box(GOGGLES, HEAD, "metal", [0.09, 0.055, 0.035], [side * 0.053, 2.008, -0.182]);
  }

  for (const [x, z] of [
    [-0.15, -0.19],
    [0.15, -0.19],
    [-0.2, 0.1],
    [0.2, 0.1],
  ] as const) {
    all.box(POUCHES, PELVIS, "canvas", [0.11, 0.14, 0.08], [x, 1.17, z], 0.92);
  }

  // A bag at the hip, on a strap over the shoulder.
  all.box(SATCHEL, PELVIS, "mat", [0.28, 0.2, 0.1], [-0.05, 1.14, 0.2], 0.95);
  all.band(SATCHEL, TORSO, "leather", 0.055, [
    [0.2, 1.77, 0.18],
    [0.17, 1.69, 0.225],
    [0.1, 1.6, 0.268],
    [0.02, 1.49, 0.25],
    [-0.1, 1.24, 0.17],
  ]);
  return all.geometry();
}

/** The loose piece that each point of a model belongs to, as the box around that. */
function boxesIn(model: THREE.BufferGeometry): THREE.Box3[] {
  const at = model.getAttribute("position");
  const pieces = piecesOf(at, Array.from(model.getIndex()?.array ?? []));
  const boxes = new Map<number, THREE.Box3>();
  const point = new THREE.Vector3();
  return pieces.map((piece, i) => {
    const box = boxes.get(piece) ?? new THREE.Box3();
    boxes.set(piece, box.expandByPoint(point.fromBufferAttribute(at, i)));
    return box;
  });
}

/** Marks the planks in the model of an engineer, which are what reaches over the helmet. */
export function withPlanks(model: THREE.BufferGeometry): THREE.BufferGeometry {
  const kit = boxesIn(model).map((box) => {
    if (box.max.y < OVER_HELMET_M) return 0;
    const x = (box.min.x + box.max.x) / 2;
    return Math.abs(x) < 0.06 ? MIDDLE : x < 0 ? LEFT : RIGHT;
  });
  return model.setAttribute("kit", new THREE.Float32BufferAttribute(kit, 1));
}

/** The same as `withKit` for whoever has the launcher, with the rocket as a piece that can be gone. */
export function withRocket(model: THREE.BufferGeometry): THREE.BufferGeometry {
  const rocket = boxesIn(model).map(({ max }) => max.z < ROCKET_Z);
  const all = withKit(model);
  const kit = all.getAttribute("kit");
  rocket.forEach((is, i) => {
    if (is) kit.setX(i, LOADED);
  });
  return all;
}

/** The same model with everything that one of them may wear. Call it once it has its joints. */
export function withKit(model: THREE.BufferGeometry): THREE.BufferGeometry {
  const body = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "uv", "boneIds", "boneShares"]) {
    const from = model.getAttribute(name);
    const numbers = new Float32Array(from.count * from.itemSize);
    for (let i = 0; i < from.count; i++) {
      for (let k = 0; k < from.itemSize; k++) {
        numbers[i * from.itemSize + k] = from.getComponent(i, k);
      }
    }
    body.setAttribute(name, new THREE.BufferAttribute(numbers, from.itemSize));
  }
  const { count } = model.getAttribute("position");
  body.setAttribute("kit", new THREE.BufferAttribute(new Float32Array(count), 1));
  body.setIndex(Array.from(model.getIndex()?.array ?? []));
  const all = mergeGeometries([body, pieces()]);
  if (!all) throw new Error("the kit does not fit the model");
  return all;
}
