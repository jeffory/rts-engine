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
