/** Plain armoured shapes with hard edges, for buildings that have no model of their own yet. */

import * as THREE from "three";
import { Builder } from "./structure-model.ts";

const paint = (hex: number) => new THREE.Color(hex);
export const PAINT = {
  olive: paint(0x6f6849),
  deep: paint(0x565139),
  trim: paint(0x3b382a),
  concrete: paint(0x8f8a7e),
  steel: paint(0x3a3a35),
  pale: paint(0xb4af9b),
  sand: paint(0x94825b),
  black: paint(0x0b0a08),
  glass: paint(0x151b20),
  rubber: paint(0x1b1a18),
} as const;

export type Point = readonly [x: number, y: number, z: number];
/** A level of a hull. `cut` is how much of its corners is missing. */
export type Ring = readonly [width: number, depth: number, cut: number, y: number];

const UP = new THREE.Vector3(0, 1, 0);
const CORNERS = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
] as const;
const HERE: Point = [0, 0, 0];

/** With hard edges, and with an index as all others have. */
export function faceted(shape: THREE.BufferGeometry): THREE.BufferGeometry {
  const flat = shape.index ? shape.toNonIndexed() : shape;
  flat.computeVertexNormals();
  flat.setIndex(Array.from({ length: flat.getAttribute("position").count }, (_, i) => i));
  return flat;
}

function octagon([width, depth, cut, y]: Ring): Point[] {
  const [x, z] = [width / 2, depth / 2];
  return [
    [-x + cut, y, -z],
    [x - cut, y, -z],
    [x, y, -z + cut],
    [x, y, z - cut],
    [x - cut, y, z],
    [-x + cut, y, z],
    [-x, y, z - cut],
    [-x, y, -z + cut],
  ];
}

export class BlockBuilder extends Builder {
  readonly #team: THREE.Color;

  constructor(team: number) {
    super();
    this.#team = paint(team);
  }

  put(shape: THREE.BufferGeometry, colour: THREE.Color, at = HERE, shade = 1): this {
    this.add(faceted(shape.translate(...at)), colour, shade);
    return this;
  }

  /** `at` is the middle of its foot. */
  box(size: Point, at: Point, colour: THREE.Color = PAINT.olive, turn = 0, shade = 1): this {
    const box = new THREE.BoxGeometry(...size).translate(0, size[1] / 2, 0).rotateY(turn);
    return this.put(box, colour, at, shade);
  }

  /** Armour through all levels from the lowest to the highest, closed at the top. */
  hull(rings: readonly Ring[], at = HERE, colour: THREE.Color = PAINT.olive): this {
    const points: number[] = [];
    const face = (...corners: (Point | undefined)[]) => {
      for (const corner of corners) points.push(...(corner ?? HERE));
    };
    const levels = rings.map(octagon);
    levels.slice(1).forEach((high, i) => {
      const low = levels[i] ?? high;
      for (let k = 0; k < 8; k++) {
        const next = (k + 1) % 8;
        face(low[k], high[k], low[next], low[next], high[k], high[next]);
      }
    });
    const top = levels.at(-1) ?? [];
    for (let k = 1; k < 7; k++) face(top[0], top[k + 1], top[k]);
    const shape = new THREE.BufferGeometry();
    shape.setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
    return this.put(shape, colour, at);
  }

  /** What all of it stands on. It goes far down, because the ground is not quite level. */
  footing(width: number, depth: number): this {
    this.box([width, 1.8, depth], [0, -1.62, 0], PAINT.concrete);
    this.step();
    return this;
  }

  tube(
    from: Point,
    to: Point,
    radius: number,
    colour: THREE.Color = PAINT.steel,
    sides = 8,
    end = radius,
  ): this {
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const way = b.clone().sub(a);
    const tube = new THREE.CylinderGeometry(end, radius, way.length(), sides);
    tube.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, way.normalize()));
    return this.put(tube, colour, a.add(b).multiplyScalar(0.5).toArray());
  }

  /** Four posts with braces between them. `half` is how far they are from the middle. */
  mast(x: number, z: number, from: number, to: number, half: number, top = half): this {
    const at = (share: number, corner: number): Point => {
      const [i, j] = CORNERS[corner % 4] ?? [0, 0];
      const wide = half + (top - half) * share;
      return [x + i * wide, from + (to - from) * share, z + j * wide];
    };
    for (let k = 0; k < 4; k++) this.tube(at(0, k), at(1, k), 0.09, PAINT.steel, 5);
    const levels = Math.max(1, Math.round((to - from) / (2.4 * half)));
    for (let level = 0; level < levels; level++) {
      const odd = level % 2;
      for (let k = 0; k < 4; k++) {
        const [low, high] = [at(level / levels, k + odd), at((level + 1) / levels, k + 1 - odd)];
        this.tube(low, high, 0.05, PAINT.steel, 4);
      }
    }
    return this;
  }

  /** A door in a front that is at `z`, with a frame that stands out. */
  door(x: number, z: number, width = 1.7, height = 2.1): this {
    this.box([width + 0.7, height + 0.4, 0.5], [x, 0.15, z], PAINT.trim);
    return this.box([width, height, 0.56], [x, 0.18, z - 0.04], PAINT.deep, 0, 1.25);
  }

  /** A patch in the colour of whoever had it built. */
  stripe(width: number, depth: number, at: Point): this {
    return this.box([width, 0.06, depth], at, this.#team);
  }

  vent(x: number, y: number, z: number, size = 0.9): this {
    this.box([size, 0.35, size], [x, y, z], PAINT.trim);
    return this.box([size * 0.75, 0.12, size * 0.75], [x, y + 0.35, z], PAINT.steel);
  }

  /** Two rows of sandbags. */
  sacks(x: number, z: number, width: number, y = 0.1): this {
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < Math.round(width / 0.7) - row; i++) {
        const along = x - width / 2 + 0.35 + 0.7 * i + 0.35 * row;
        this.bag([along, y + 0.12 + 0.24 * row, z], 0, 1 + 0.2 * ((i * 7) % 3));
      }
    }
    return this;
  }

  crates(
    x: number,
    z: number,
    columns: number,
    rows: number,
    colours: readonly THREE.Color[] = [PAINT.olive, PAINT.sand, PAINT.deep],
  ): this {
    const crate: Ring[] = [
      [1.7, 1.2, 0.2, 0],
      [1.7, 1.2, 0.2, 0.9],
      [1.5, 1, 0.2, 1],
    ];
    for (let i = 0; i < columns; i++) {
      for (let j = 0; j < rows - (i % 2); j++) {
        const at: Point = [x + 1.85 * i, 0.15 + 1.02 * j, z];
        this.hull(crate, at, colours[(i + 2 * j) % colours.length]);
      }
    }
    return this;
  }
}
