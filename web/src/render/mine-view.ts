/** Mines on their four legs, each in a ring that says whose it is. */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Mine } from "../sim/mines.ts";
import type { TerrainField } from "../terrain/field.ts";
import { hash } from "../terrain/noise.ts";
import { GroundMarks, ringShape } from "./ground-marks.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";

type Point = readonly [x: number, y: number, z: number];

const OLIVE = 0x5c6046;
const WORN = 0x6f7257;
const GREY = 0x4b4e50;
const AMBER = 0xffa62e;
/** Of the disc above the ground. */
const UP_M = 0.24;
const OURS = 0xf2ead2;
const THEIRS = 0xff6a48;
export const MINE_RING_M = 0.95;
/** More than both sides may have, and what a map brings with it. */
const CAPACITY = 512;

const matrix = new THREE.Matrix4();
const white = new THREE.Color(1, 1, 1);

function painted(shape: THREE.BufferGeometry, hex: number, shade = 1): THREE.BufferGeometry {
  const { r, g, b } = new THREE.Color(hex);
  const count = shape.getAttribute("position").count;
  const paint = Array.from({ length: count }, () => [r * shade, g * shade, b * shade]).flat();
  shape.setAttribute("color", new THREE.Float32BufferAttribute(paint, 3));
  shape.deleteAttribute("uv");
  return shape;
}

function disc(radius: number, high: number, y: number, narrow: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(radius * narrow, radius, high, 12).translate(0, y, 0);
}

function bar(from: Point, to: Point, wide: number): THREE.BufferGeometry {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const along = b.clone().sub(a);
  const turn = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    along.clone().normalize(),
  );
  const middle = a.add(b).multiplyScalar(0.5);
  const shape = new THREE.CylinderGeometry(wide / 2, wide / 2, along.length(), 4, 1);
  return shape.applyQuaternion(turn).translate(middle.x, middle.y, middle.z);
}

export function mineGeometry(): THREE.BufferGeometry {
  const parts = [
    painted(disc(0.35, 0.025, UP_M - 0.03, 1), WORN, 1.1),
    painted(disc(0.34, 0.1, UP_M, 0.8), OLIVE, 1.05),
    painted(disc(0.2, 0.07, UP_M + 0.08, 0.8), GREY),
    painted(disc(0.06, 0.05, UP_M + 0.135, 1), AMBER, 1.6),
  ];
  for (let i = 0; i < 4; i++) {
    const turn = (i * Math.PI) / 2 + 0.6;
    const [s, c] = [Math.sin(turn), Math.cos(turn)];
    const knee: Point = [s * 0.44, UP_M + 0.1, c * 0.44];
    parts.push(painted(bar([s * 0.26, UP_M, c * 0.26], knee, 0.06), GREY, 0.9));
    parts.push(painted(bar(knee, [s * 0.62, 0, c * 0.62], 0.045), GREY, 0.8));
  }
  return mergeGeometries(parts);
}

export class MineView {
  readonly object = new THREE.Group();
  readonly #ground: TerrainField;
  readonly #bodies: THREE.InstancedMesh;
  readonly #rings: GroundMarks;
  #shown: readonly Mine[] = [];

  /** The material is that of the timber in trenches. */
  constructor(ground: TerrainField, solid: THREE.Material) {
    this.#ground = ground;
    this.#bodies = new THREE.InstancedMesh(mineGeometry(), solid, CAPACITY);
    this.#bodies.castShadow = this.#bodies.receiveShadow = true;
    prepareInstances(this.#bodies);
    this.#rings = new GroundMarks(ringShape(0.84, 1), ground, CAPACITY, 0.85);
    this.object.add(this.#bodies, this.#rings.object);
  }

  get shown(): readonly Mine[] {
    return this.#shown;
  }

  show(mines: readonly Mine[]): void {
    if (mines.length === 0 && this.#shown.length === 0) return;
    this.#shown = mines;
    const drawn = mines.slice(0, CAPACITY);
    this.#rings.start();
    drawn.forEach(({ x, z, own }, i) => {
      // They do not all stand the same way.
      matrix.makeRotationY(hash(Math.round(x * 10), Math.round(z * 10)) * 2 * Math.PI);
      matrix.setPosition(x, this.#ground.heightAt(x, z), z);
      this.#bodies.setMatrixAt(i, matrix);
      this.#bodies.setColorAt(i, white);
      this.#rings.add(x, z, 0, MINE_RING_M, MINE_RING_M, own ? OURS : THEIRS);
    });
    this.#bodies.count = drawn.length;
    uploadInstances(this.#bodies);
    this.#rings.finish();
  }
}
