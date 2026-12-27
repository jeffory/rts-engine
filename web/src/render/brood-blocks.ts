/**
 * What the buildings of a swarm look like until they have models: mounds with
 * holes in them, and ribs that hold them up. The front is towards -z.
 */

import * as THREE from "three";
import type { BlockBuilder } from "./block-builder.ts";

const CRUST = new THREE.Color(0x6d6256);
const SKIN = new THREE.Color(0x8d8172);
const BONE = new THREE.Color(0xb9ae98);
const HOLE = new THREE.Color(0x120d0a);

/** A lump that gets narrower towards the top, on ground that is not quite level. */
function lump(b: BlockBuilder, [x, z]: [number, number], wide: number, high: number): void {
  const cut = wide * 0.28;
  b.hull(
    [
      [wide, wide, cut, -1.2],
      [wide * 0.96, wide * 0.96, cut, high * 0.2],
      [wide * 0.74, wide * 0.74, cut * 0.8, high * 0.62],
      [wide * 0.42, wide * 0.42, cut * 0.5, high * 0.92],
      [wide * 0.2, wide * 0.2, cut * 0.2, high],
    ],
    [x, 0, z],
    CRUST,
  );
}

/** Ribs all round, from the foot of a lump to near its top. */
function ribs(b: BlockBuilder, wide: number, high: number, count: number): void {
  for (let i = 0; i < count; i++) {
    const turn = ((i + 0.5) / count) * 2 * Math.PI;
    const at = (out: number, y: number) =>
      [Math.sin(turn) * out * wide, y * high, Math.cos(turn) * out * wide] as const;
    b.tube(at(0.49, -0.1), at(0.44, 0.45), 0.035 * high, BONE, 6);
    b.tube(at(0.44, 0.45), at(0.2, 0.98), 0.035 * high, BONE, 6, 0.012 * high);
    if (i % 3 === 2) b.step();
  }
}

/** Where they come out, with a lip around it. */
function mouth(b: BlockBuilder, z: number, wide: number, high: number): void {
  b.hull(
    [
      [wide * 1.35, 1.5, 0.5, 0],
      [wide * 1.2, 1.5, 0.5, high * 0.8],
      [wide * 0.7, 1.4, 0.4, high * 1.15],
    ],
    [0, 0, z + 0.7],
    SKIN,
  );
  b.box([wide, high, 0.3], [0, 0, z], HOLE);
}

export function hive(b: BlockBuilder): void {
  lump(b, [0, 0.6], 15.6, 6);
  b.step();
  lump(b, [-5.2, 5], 6.4, 3.4);
  lump(b, [5.4, 4.6], 6, 3);
  b.step();
  lump(b, [5.8, -4.8], 5, 2.4);
  b.step();
  mouth(b, -8.2, 3.4, 2.6);
  // Vents, which show whose it is too.
  for (const [x, z, y] of [
    [-5.2, 5, 3.3],
    [5.4, 4.6, 2.9],
    [5.8, -4.8, 2.3],
  ] as const) {
    b.tube([x, y - 0.5, z], [x, y + 0.6, z], 0.8, SKIN, 8, 0.6);
    b.tube([x, y + 0.45, z], [x, y + 0.64, z], 0.45, HOLE, 8);
  }
  b.stripe(2.4, 2.4, [0, 6.05, 0.6]);
  b.step();
  // The last ones to be there are the first to go when it is shot at.
  ribs(b, 15.6, 6.3, 9);
}

export function nest(b: BlockBuilder): void {
  lump(b, [0, 0.4], 8.2, 3.1);
  b.step();
  lump(b, [-2.7, 2.7], 3.4, 1.7);
  b.step();
  mouth(b, -4.4, 2, 1.6);
  b.stripe(1.3, 1.3, [0, 3.14, 0.4]);
  b.step();
  ribs(b, 8.2, 3.2, 7);
}
