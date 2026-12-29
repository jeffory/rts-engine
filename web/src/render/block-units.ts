/**
 * Plain shapes for units that have no model yet, by the name of the model that
 * they are to get. They face -z like all others, and stand on the ground at 0.
 */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Its size, and then its middle. */
type Box = readonly [w: number, h: number, d: number, x: number, y: number, z: number];

/** The same on both sides, so far from the middle, and so far to the front and to the back. */
const four = (size: readonly [number, number, number], x: number, y: number, z: number): Box[] =>
  [-x, x].flatMap((x) => [-z, z].map((z): Box => [...size, x, y, z]));

const SHAPES: Readonly<Record<string, readonly Box[]>> = {
  // On four legs, with a tail that goes up over its back.
  slinger: [
    [1.3, 0.9, 2.4, 0, 1.2, 0],
    [0.7, 0.6, 0.8, 0, 1.2, -1.5],
    [0.35, 2.2, 0.35, 0, 2.4, 1],
    [0.3, 0.3, 1.9, 0, 3.35, 0.2],
    ...four([0.25, 1.3, 0.25], 0.95, 0.65, 0.9),
  ],
  // A cab on four legs, with a hammer at its right side and a gun at its left one.
  walker: [
    [2.4, 1.5, 2.6, 0, 3.35, 0],
    [0.5, 0.5, 2, 1.5, 3.2, -1.1],
    [0.8, 1.5, 0.8, 1.5, 2.3, -2],
    [0.18, 0.18, 1.4, -1.35, 3.6, -1.4],
    ...four([0.4, 2.8, 0.4], 1.5, 1.4, 1.3),
  ],
  // High over the ground, with a rotor at each corner.
  gun_drone: [
    [0.5, 0.25, 0.7, 0, 3, 0],
    [0.1, 0.1, 0.7, 0, 2.82, -0.35],
    ...four([0.4, 0.06, 0.4], 0.42, 3.1, 0.36),
  ],
};

export function blocksFor(model: string): THREE.BufferGeometry | undefined {
  const boxes = SHAPES[model]?.map(([w, h, d, x, y, z]) =>
    new THREE.BoxGeometry(w, h, d).translate(x, y, z),
  );
  return boxes && mergeGeometries(boxes);
}

/** All of them have one colour, which stands for the picture that they do not have. */
export function blockPaint(hex: number): THREE.Texture {
  const { r, g, b } = new THREE.Color(hex);
  const pixel = new Uint8Array([r, g, b, 1].map((v) => Math.round(255 * v)));
  const paint = new THREE.DataTexture(pixel, 1, 1);
  paint.needsUpdate = true;
  return paint;
}
