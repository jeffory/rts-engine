/**
 * What the buildings of those who dig for a living look like until they have
 * models: a mine that somebody has bolted armour to. The front is towards -z.
 */

import * as THREE from "three";
import { type BlockBuilder, PAINT, type Point } from "./block-builder.ts";

const paint = (hex: number) => new THREE.Color(hex);
const OCHRE = paint(0xa28840);
const WORN = paint(0x7f6d3c);
const YELLOW = paint(0xc09a30);
const BLACK = paint(0x1c1a16);
const RUST = paint(0x6d4a30);
const LAMP = paint(0xffe9a8);

/** Yellow and black in turn, along a front that is at `z`. */
function hazard(b: BlockBuilder, [x, y, z]: Point, width: number, high = 0.4): void {
  const stripes = Math.round(width / 0.55);
  for (let i = 0; i < stripes; i++) {
    const at = x - width / 2 + (width / stripes) * (i + 0.5);
    b.box([width / stripes, high, 0.12], [at, y, z], i % 2 ? BLACK : YELLOW);
  }
}

/** A wheel that a rope runs over, upright and seen from the side. */
function wheel(b: BlockBuilder, [x, y, z]: Point, radius: number): void {
  const spokes = 6;
  for (let i = 0; i < 12; i++) {
    const [from, to] = [(i * Math.PI) / 6, ((i + 1) * Math.PI) / 6];
    const at = (turn: number): Point => [
      x,
      y + Math.cos(turn) * radius,
      z + Math.sin(turn) * radius,
    ];
    b.tube(at(from), at(to), 0.14, YELLOW, 5);
    if (i % (12 / spokes) === 0) b.tube([x, y, z], at(from), 0.06, PAINT.steel, 4);
  }
  b.tube([x - 0.35, y, z], [x + 0.35, y, z], 0.22, PAINT.trim, 8);
}

/** A house for the winding gear with armour on it, and the tower over the shaft. */
export function headquarters(b: BlockBuilder): void {
  b.footing(15, 13);
  b.hull(
    [
      [9, 10.6, 1, 0],
      [9.2, 10.8, 1, 1.2],
      [8.6, 10.2, 1, 5],
      [6, 8, 0.8, 6],
    ],
    [-2.6, 0, 0.4],
    OCHRE,
  ).step();
  for (const x of [-6.2, -3.4, 1])
    b.box([0.5, 5, 0.5], [x, 0, -4.75], WORN).box([0.5, 5, 0.5], [x, 0, 5.4], WORN);
  b.step();
  b.box([2.6, 3, 0.4], [-1.2, 0.15, -4.95], PAINT.black).box(
    [3, 0.4, 0.6],
    [-1.2, 3.15, -4.95],
    WORN,
  );
  hazard(b, [-1.2, 3.2, -5.3], 3);
  b.box([2, 0.7, 0.2], [-4.8, 3.2, -4.75], PAINT.glass).step();
  b.stripe(3.6, 2.2, [-2.6, 6.02, -0.6]).vent(-4.4, 6, 2.6, 1.1).vent(-2.6, 6, 2.8, 1.1).step();
  // The shaft, with legs that hold the tower against the pull of the ropes.
  const [x, z] = [4.4, -1.4];
  b.box([4.6, 1, 4.6], [x, 0, z], PAINT.concrete).box([2.4, 1.1, 2.4], [x, 0.02, z], PAINT.black);
  b.step();
  b.mast(x, z, 1, 8, 1.7, 1.35).step();
  b.mast(x, z, 8, 14.2, 1.35, 1).step();
  for (const side of [-1, 1])
    b.tube([x + side * 1.6, 0.1, 5.9], [x + side * 0.9, 13.8, z + 0.6], 0.2, OCHRE, 6);
  b.tube([x - 1.4, 5.2, 3.1], [x + 1.4, 5.2, 3.1], 0.12, OCHRE, 5).step();
  b.box([3, 0.3, 3], [x, 14.2, z], WORN);
  for (const side of [-0.6, 0.6]) {
    wheel(b, [x + side, 15.9, z], 1.35);
    b.tube([x + side, 15.9, z + 1.35], [x + side - 3, 4.4, 4.2], 0.04, PAINT.black, 4);
  }
  b.step();
  b.stripe(2, 1.6, [x, 14.52, z]).step();
  b.crates(-6.6, -5.6, 2, 1, [WORN, RUST]).sacks(3.6, -5.6, 3);
  b.tube([6.9, 0.1, 4.9], [6.9, 2.2, 4.9], 0.5, RUST, 10);
}

/** Where they come up: a block with the mouth of a shaft beside it, and a cage. */
export function shiftHouse(b: BlockBuilder): void {
  b.footing(11, 9);
  b.hull(
    [
      [5.6, 7.6, 0.8, 0],
      [5.8, 7.8, 0.8, 0.9],
      [5.6, 7.6, 0.8, 3.4],
      [4.2, 6.2, 0.6, 4.2],
    ],
    [-2.3, 0, 0.2],
    OCHRE,
  ).step();
  b.box([1.9, 2.5, 0.3], [-2.3, 0.15, -3.75], PAINT.black);
  hazard(b, [-2.3, 2.7, -3.85], 2.4, 0.35);
  b.box([0.5, 0.25, 0.2], [-4.2, 2.8, -3.75], LAMP)
    .box([0.5, 0.25, 0.2], [-0.4, 2.8, -3.75], LAMP)
    .box([0.3, 0.8, 3.4], [-5.2, 1.9, 0.4], PAINT.glass)
    .step();
  b.stripe(2.8, 1.8, [-2.3, 4.22, -0.6]).vent(-3.2, 4.15, 2).vent(-1.5, 4.15, 2).step();
  const [x, z] = [2.9, 0.4];
  for (let i = 0; i < 10; i++) {
    const turn = (i / 10) * 2 * Math.PI;
    const at: Point = [x + 2 * Math.sin(turn), 0, z + 2 * Math.cos(turn)];
    b.box([1.36, 1, 0.6], at, PAINT.concrete, turn);
  }
  b.tube([x, 0, z], [x, 0.3, z], 1.8, PAINT.black, 12).step();
  for (const [i, j] of [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ] as const)
    b.tube([x + 1.3 * i, 0.1, z + 1.3 * j], [x + 0.8 * i, 6.2, z + 0.8 * j], 0.11, WORN, 5);
  b.box([1.9, 0.2, 1.9], [x, 6.1, z], WORN).step();
  b.box([1.5, 2.2, 1.5], [x, 0.9, z], RUST).box([1.6, 0.2, 1.6], [x, 3.1, z], YELLOW);
  b.tube([x, 3.2, z], [x, 6, z], 0.05, PAINT.black, 4);
  wheel(b, [x, 6.9, z], 0.75);
  b.step();
  b.crates(0.9, -3.7, 2, 1, [RUST, WORN]).sacks(-4.4, -4.1, 1.6);
}

/** A platform under a crane, with a shed and a machine that is half taken apart. */
export function conversionYard(b: BlockBuilder): void {
  b.footing(18, 15);
  b.box([11, 0.3, 11], [-2.6, 0.15, 0.6], PAINT.steel);
  hazard(b, [-2.6, 0.2, -5], 11, 0.3);
  b.step();
  // The crane stands over it on four legs.
  for (const x of [-8, 2.8]) {
    for (const z of [-3.2, 4.4])
      b.tube([x, 0.1, z * 1.2], [x, 8, z * 0.8], 0.28, YELLOW, 6).box(
        [1, 0.5, 1],
        [x, 0, z * 1.2],
        PAINT.concrete,
      );
    b.tube([x, 4.4, -3.4], [x, 4.4, 4.5], 0.14, OCHRE, 5).step();
  }
  b.box([12.4, 0.9, 0.8], [-2.6, 7.9, -2.2], YELLOW).box(
    [12.4, 0.9, 0.8],
    [-2.6, 7.9, 3.2],
    YELLOW,
  );
  b.step();
  b.box([1.6, 0.7, 6.4], [-3.4, 8.8, 0.5], WORN)
    .box([1.2, 0.8, 1.4], [-3.4, 8.1, 0.5], PAINT.trim)
    .stripe(1.4, 3, [-3.4, 9.52, 0.5]);
  b.tube([-3.4, 8.1, 0.5], [-3.4, 4.2, 0.5], 0.06, PAINT.black, 4)
    .box([0.5, 0.6, 0.4], [-3.4, 3.7, 0.5], RUST)
    .step();
  // What is being made: a hull on blocks, with a track off.
  b.box([3, 1, 5], [-3.4, 0.9, 0.6], OCHRE).box([2.4, 0.8, 2.4], [-3.4, 1.9, 1.4], WORN);
  b.box([0.7, 0.9, 5], [-5.4, 0.5, 0.6], PAINT.rubber).step();
  b.tube([-3.4, 1.7, -2], [-3.4, 1.4, -3.9], 0.3, PAINT.steel, 8);
  b.box([0.7, 0.2, 4.6], [-0.4, 0.45, 0.8], PAINT.rubber, 0.2).step();
  b.hull(
    [
      [5, 10, 0.6, 0],
      [5, 10, 0.6, 3.4],
      [3.4, 8.6, 0.5, 4.4],
    ],
    [6.1, 0, 1.6],
    OCHRE,
  ).step();
  b.box([3.4, 2.8, 0.3], [6.1, 0.15, -3.45], PAINT.black);
  hazard(b, [6.1, 2.95, -3.55], 3.6);
  b.stripe(2.4, 3.4, [6.1, 4.42, 0.4]).vent(6.1, 4.35, 4, 1.4).step();
  b.crates(4.6, -5.6, 2, 2, [RUST, WORN, OCHRE]);
  b.tube([-7.6, 0.1, -6.3], [-5.6, 0.1, -6.3], 0.55, RUST, 10);
}
