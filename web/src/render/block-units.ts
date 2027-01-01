/**
 * Plain shapes for units that have no model yet, by the name of the model that
 * they are to get. They face -z like all others, and stand on the ground at 0.
 */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Its size, and then its middle. */
type Box = readonly [w: number, h: number, d: number, x: number, y: number, z: number];

/** The same on both sides, so far from the middle. */
const pair = (size: readonly [number, number, number], x: number, y: number, z: number): Box[] =>
  [-x, x].map((x): Box => [...size, x, y, z]);

interface Shape {
  /** What stands for the picture that it does not have. */
  colour: number;
  boxes: readonly Box[];
}

const SHAPES: Readonly<Record<string, Shape>> = {
  // A drill rig on tracks, with a long rail for the rods and two feet at its back.
  rod_gun: {
    colour: 0x9a7b45,
    boxes: [
      ...pair([0.55, 0.85, 4.6], 1.15, 0.43, 0),
      [1.9, 0.7, 3.8, 0, 0.95, 0.2],
      [1.1, 0.9, 1.3, -0.55, 1.75, 1],
      [0.42, 0.42, 5.2, 0.45, 1.85, -1.3],
      [0.7, 0.75, 1.1, 0.45, 1.8, 1.3],
      ...pair([0.3, 0.9, 0.5], 0.95, 0.45, 2.5),
    ],
  },
  // A six-wheeled car with two thin barrels that point up, and a round radar behind them.
  flak_car: {
    colour: 0x6d7355,
    boxes: [
      ...pair([0.4, 0.9, 0.9], 1.05, 0.45, -1.6),
      ...pair([0.4, 0.9, 0.9], 1.05, 0.45, 0.1),
      ...pair([0.4, 0.9, 0.9], 1.05, 0.45, 1.6),
      [1.8, 0.8, 4.6, 0, 1, 0],
      [1.6, 0.5, 1, 0, 1.6, -1.5],
      [1.3, 0.7, 1.4, 0, 1.75, 0.7],
      ...pair([0.12, 0.12, 2.4], 0.5, 2.25, -0.5),
      ...pair([0.3, 0.4, 0.8], 0.5, 2.1, 0.6),
      [0.7, 0.6, 0.12, 0, 2.4, 1.3],
    ],
  },
  // A narrow cabin between two wide rotors, with rockets under short wings.
  gunship: {
    colour: 0x6d7355,
    boxes: [
      [1.2, 1.3, 3.6, 0, 0.85, -0.6],
      [0.8, 0.6, 1.1, 0, 0.7, -2.7],
      [0.4, 0.45, 2.8, 0, 1.15, 2.4],
      [0.12, 1, 0.7, 0, 1.6, 3.6],
      [4.4, 0.16, 0.8, 0, 1.2, -0.3],
      ...pair([0.45, 0.45, 1.5], 1.3, 0.75, -0.4),
      ...pair([2.6, 0.06, 0.28], 2.3, 1.7, -0.3),
      ...pair([0.28, 0.06, 2.6], 2.3, 1.7, -0.3),
      ...pair([0.3, 0.6, 0.3], 2.3, 1.4, -0.3),
    ],
  },
  // On four legs, with a fan of long quills over its back.
  quillback: {
    colour: 0x7d3b2c,
    boxes: [
      [0.8, 0.6, 1.7, 0, 0.85, 0.1],
      [0.45, 0.4, 0.6, 0, 0.8, -1],
      ...pair([0.16, 0.8, 0.16], 0.5, 0.4, -0.5),
      ...pair([0.16, 0.8, 0.16], 0.5, 0.4, 0.8),
      [0.07, 1.4, 0.07, 0, 1.8, 0.1],
      ...pair([0.07, 1.3, 0.07], 0.22, 1.7, -0.25),
      ...pair([0.07, 1.3, 0.07], 0.22, 1.7, 0.45),
      ...pair([0.07, 1.1, 0.07], 0.4, 1.55, 0.1),
    ],
  },
  // A thin body with wings that are wider than it is long.
  flock: {
    colour: 0x8d4a35,
    boxes: [
      [0.22, 0.2, 0.9, 0, 0.2, 0],
      [0.1, 0.1, 0.4, 0, 0.18, -0.6],
      ...pair([0.7, 0.04, 0.42], 0.45, 0.28, -0.05),
      ...pair([0.5, 0.04, 0.22], 0.95, 0.34, 0.1),
    ],
  },
  // A short, very wide barrel on tracks, and a bin of scrap behind it.
  scrap_thrower: {
    colour: 0x9a7b45,
    boxes: [
      ...pair([0.55, 0.85, 4.2], 1.2, 0.43, 0),
      [1.9, 0.6, 3.4, 0, 1, 0.1],
      [1.5, 0.9, 1.4, 0, 1.75, 0.2],
      [0.8, 0.8, 1.9, 0, 2.1, -1],
      [1, 1, 0.3, 0, 2.1, -1.9],
      [1.7, 0.9, 1.1, 0, 1.8, 1.5],
    ],
  },
  // An open frame between four rotors, and the charge that hangs below it.
  lifter: {
    colour: 0x9a7b45,
    boxes: [
      [1.3, 1.1, 1.6, 0, 1.7, -2.1],
      [0.7, 0.5, 4.4, 0, 2, 0.4],
      ...pair([3, 0.24, 0.3], 1.7, 2.1, -1.4),
      ...pair([3, 0.24, 0.3], 1.7, 2.1, 1.9),
      ...pair([1.9, 0.07, 0.3], 3, 2.5, -1.4),
      ...pair([0.3, 0.07, 1.9], 3, 2.5, -1.4),
      ...pair([1.9, 0.07, 0.3], 3, 2.5, 1.9),
      ...pair([0.3, 0.07, 1.9], 3, 2.5, 1.9),
      [0.1, 1, 0.1, 0, 1.3, 0.3],
      [0.9, 0.7, 0.9, 0, 0.45, 0.3],
    ],
  },
  // Hardly more than a swollen sack on four short legs, with a small head.
  burster: {
    colour: 0x8a5a2c,
    boxes: [
      [0.85, 0.75, 0.95, 0, 0.8, 0.15],
      [0.6, 0.3, 0.65, 0, 1.25, 0.2],
      [0.35, 0.3, 0.4, 0, 0.6, -0.5],
      ...pair([0.14, 0.55, 0.14], 0.4, 0.28, -0.3),
      ...pair([0.14, 0.55, 0.14], 0.4, 0.28, 0.5),
    ],
  },
  // A house on wide tracks, with a long arm in front that carries a wheel of buckets.
  excavator: {
    colour: 0x9a7b45,
    boxes: [
      ...pair([1.7, 1.7, 9.6], 2.5, 0.85, 0.6),
      [4.2, 1.2, 7.4, 0, 1.9, 0.8],
      [4.8, 2.6, 5.2, 0, 3.7, 1.9],
      [1.7, 1.6, 1.9, -1.5, 5.6, 0.4],
      [2.2, 0.7, 2.8, 1.2, 5.3, 2.8],
      [1.1, 1, 5.4, 0, 3, -2.9],
      ...pair([0.24, 0.24, 5.6], 0.9, 4.4, -2.4),
      [0.9, 3.6, 1.5, 0, 2.1, -6],
      [0.9, 1.5, 3.6, 0, 2.1, -6],
      [0.8, 2.7, 2.7, 0, 2.1, -6],
      [2.4, 0.5, 0.5, 0, 2.1, -6],
      ...pair([0.3, 1.5, 0.3], 1.9, 5.7, 4),
    ],
  },
  // Low and flat, with long hooked arms at the front to hold on with.
  latcher: {
    colour: 0x7d3b2c,
    boxes: [
      [0.75, 0.3, 1.05, 0, 0.42, 0.1],
      [0.4, 0.26, 0.4, 0, 0.42, -0.6],
      ...pair([0.12, 0.12, 0.75], 0.42, 0.5, -0.75),
      ...pair([0.12, 0.42, 0.12], 0.42, 0.3, -1.1),
      ...pair([0.5, 0.1, 0.12], 0.6, 0.3, -0.15),
      ...pair([0.5, 0.1, 0.12], 0.6, 0.3, 0.25),
      ...pair([0.5, 0.1, 0.12], 0.6, 0.3, 0.6),
    ],
  },
};

export interface Blocks {
  geometry: THREE.BufferGeometry;
  map: THREE.Texture;
}

export function blocksFor(model: string): Blocks | undefined {
  const shape = SHAPES[model];
  if (!shape) return undefined;
  const boxes = shape.boxes.map(([w, h, d, x, y, z]) =>
    new THREE.BoxGeometry(w, h, d).translate(x, y, z),
  );
  const { r, g, b } = new THREE.Color(shape.colour);
  const pixel = new Uint8Array([r, g, b, 1].map((v) => Math.round(255 * v)));
  const map = new THREE.DataTexture(pixel, 1, 1);
  map.needsUpdate = true;
  return { geometry: mergeGeometries(boxes), map };
}
