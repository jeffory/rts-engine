/** One metre of wire along x, two metres deep, which many of the same make a line of. */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";
import type { WireLook } from "../terrain/wire.ts";

type Point = readonly [x: number, y: number, z: number];

const STEEL = new THREE.Color(0xb0aa9b);
const RUST = new THREE.Color(0x6b4a35);
/** Of the tape that a coil is made of, and of its blades. */
const [TAPE_M, BLADE_M] = [0.036, 0.085];
/** Turns of a coil in one metre, and the corners of one turn. */
const [TURNS, CORNERS] = [4, 12];
const STAKE_M = 0.055;

/** From -1 to 1. */
const luck = (a: number, b: number): number => 2 * hash(Math.round(a * 10), b) - 1;

interface Bend {
  from?: number;
  to?: number;
  /** How much of its height is left. */
  squash?: number;
  phase?: number;
  /** How far it is bent out of shape. */
  wild?: number;
  /** Its front is so much further along than its back, so that rings can be seen
   * from the side, and not only their edges. */
  open?: number;
}

class Tape {
  readonly #at: number[] = [];
  readonly #paint: number[] = [];

  #triangle(paint: THREE.Color, shade: number, ...corners: readonly Point[]): void {
    for (const corner of corners) {
      this.#at.push(...corner);
      this.#paint.push(paint.r * shade, paint.g * shade, paint.b * shade);
    }
  }

  coil(y: number, z: number, radius: number, bend: Bend = {}): void {
    const { from = -0.5, to = 0.5, squash = 1, phase = 0, wild = 0, open = 0.3 } = bend;
    const count = Math.max(1, Math.round((to - from) * TURNS)) * CORNERS;
    const wide = 1 + (1 - squash) * 0.5;
    const shade = 1 + 0.1 * luck(phase, 2);
    let last: Point | undefined;
    for (let i = 0; i <= count; i++) {
      const turn = (2 * Math.PI * i) / CORNERS + phase;
      const sway = wild * luck(i, 5);
      const place = (round: number, aside = 0): Point => [
        from + ((to - from) * i) / count + Math.sin(turn) * open + sway * 0.3 + aside,
        Math.max(0.02, y + Math.cos(turn) * round * squash + sway * 0.12),
        z + Math.sin(turn) * round * wide + sway * 0.2,
      ];
      const at = place(radius);
      const half = TAPE_M / 2;
      if (last) {
        const [[ax, ay, az], [bx, by, bz]] = [last, at];
        const [a, b]: Point[] = [
          [ax - half, ay, az],
          [ax + half, ay, az],
        ] as const;
        const [c, d]: Point[] = [
          [bx - half, by, bz],
          [bx + half, by, bz],
        ] as const;
        if (a && b && c && d) {
          this.#triangle(STEEL, shade, a, b, c);
          this.#triangle(STEEL, shade, c, b, d);
        }
      }
      if (i % 3 === 0) {
        const blade = [place(radius, -0.04), place(radius, 0.04), place(radius + BLADE_M)];
        this.#triangle(STEEL, 1.25, ...blade);
      }
      last = at;
    }
  }

  /** Four sides from one end to the other. */
  stake([ax, ay, az]: Point, [bx, by, bz]: Point): void {
    const half = STAKE_M / 2;
    const corners = [
      [-half, -half],
      [half, -half],
      [half, half],
      [-half, half],
    ] as const;
    const flat = Math.abs(by - ay) < Math.hypot(bx - ax, bz - az);
    const end = (x: number, y: number, z: number, [p, q]: readonly [number, number]): Point =>
      flat ? [x, y + p, z + q] : [x + p, y, z + q];
    corners.forEach((corner, i) => {
      const next = corners[(i + 1) % 4] ?? corner;
      const [a, b] = [end(ax, ay, az, corner), end(ax, ay, az, next)];
      const [c, d] = [end(bx, by, bz, corner), end(bx, by, bz, next)];
      this.#triangle(RUST, 1, a, c, b);
      this.#triangle(RUST, 1, b, c, d);
    });
  }

  finish(): THREE.BufferGeometry {
    const shape = new THREE.BufferGeometry();
    shape.setAttribute("position", new THREE.Float32BufferAttribute(this.#at, 3));
    shape.setAttribute("color", new THREE.Float32BufferAttribute(this.#paint, 3));
    shape.computeVertexNormals();
    return shape;
  }
}

/** For a material that shows both sides. */
export function coilGeometry(look: WireLook): THREE.BufferGeometry {
  const tape = new Tape();
  const stakes = () => {
    for (const z of [-0.42, 0.42]) tape.stake([0, -0.15, z], [0, 0.95, z]);
  };
  if (look === "begun") {
    stakes();
    tape.coil(0.4, -0.42, 0.4);
  } else if (look === "whole") {
    stakes();
    tape.coil(0.4, -0.42, 0.4);
    tape.coil(0.4, 0.42, 0.4, { phase: 2, open: -0.3 });
    tape.coil(1, 0, 0.36, { phase: 1 });
  } else if (look === "torn") {
    tape.stake([0, -0.15, -0.42], [0.12, 0.9, -0.3]);
    tape.coil(0.36, -0.44, 0.36, { to: 0.15, wild: 0.6 });
    tape.coil(0.36, 0.44, 0.36, { phase: 2, from: -0.1, wild: 0.7 });
    tape.coil(0.12, 0.1, 0.3, { phase: 1, squash: 0.3, wild: 0.8 });
  } else {
    tape.coil(0.07, -0.42, 0.42, { squash: 0.13, wild: 0.25 });
    tape.coil(0.07, 0.42, 0.42, { phase: 2, squash: 0.13, wild: 0.25 });
    tape.stake([-0.3, 0.05, -0.3], [0.45, 0.07, 0.2]);
  }
  return tape.finish();
}
