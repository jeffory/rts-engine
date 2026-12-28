/**
 * One figure painted on the ground, whatever shape that has. In contrast to
 * `GroundMarks` it bends with the ground, and is only made again when it changes.
 */

import * as THREE from "three";
import type { TerrainField } from "../terrain/field.ts";

type Spot = readonly [x: number, z: number];

export interface Paint {
  hex: number;
  /** From 0 to 1. */
  light: number;
}

const LIFT_M = 0.16;
/** Pieces of a whole ring. */
const PIECES = 60;

const colour = new THREE.Color();

/** All figures share one, or each would have a shader of its own. */
export const paintMaterial = (): THREE.Material =>
  new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    fog: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

/** A place on a circle. Turns are clockwise from the north, from 0 to 1. */
const on = ([x, z]: Spot, far: number, turn: number): Spot => [
  x + Math.sin(2 * Math.PI * turn) * far,
  z - Math.cos(2 * Math.PI * turn) * far,
];

export class GroundPaint {
  readonly mesh: THREE.Mesh;
  readonly #ground: TerrainField;
  readonly #places: THREE.BufferAttribute;
  readonly #colours: THREE.BufferAttribute;
  #count = 0;

  /** `most` is how many corners of triangles there can be. */
  constructor(ground: TerrainField, material: THREE.Material, most: number) {
    this.#ground = ground;
    this.#places = new THREE.BufferAttribute(new Float32Array(3 * most), 3);
    this.#colours = new THREE.BufferAttribute(new Float32Array(4 * most), 4);
    const geometry = new THREE.BufferGeometry();
    for (const attribute of [this.#places, this.#colours]) {
      attribute.setUsage(THREE.DynamicDrawUsage);
    }
    geometry.setAttribute("position", this.#places);
    geometry.setAttribute("color", this.#colours);
    geometry.setDrawRange(0, 0);
    // In view as long as it is empty, so that its shader is there before the battle.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Number.POSITIVE_INFINITY);
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.renderOrder = 2;
  }

  start(): void {
    this.#count = 0;
  }

  /** A part of a ring. */
  arc(middle: Spot, inner: number, outer: number, from: number, to: number, paint: Paint): void {
    const pieces = Math.max(1, Math.ceil((to - from) * PIECES));
    for (let i = 0; i < pieces; i++) {
      const [s, t] = [from + ((to - from) * i) / pieces, from + ((to - from) * (i + 1)) / pieces];
      const [a, b] = [on(middle, inner, s), on(middle, inner, t)];
      const [c, d] = [on(middle, outer, t), on(middle, outer, s)];
      for (const corner of [a, b, c, a, c, d]) this.#corner(corner, paint);
    }
  }

  /** A tooth on a ring, `wide` in turns, with its point somewhere else than its base. */
  tooth(middle: Spot, base: number, point: number, at: number, wide: number, paint: Paint): void {
    const corners = [
      on(middle, base, at - wide / 2),
      on(middle, base, at + wide / 2),
      on(middle, point, at),
    ];
    for (const corner of corners) this.#corner(corner, paint);
  }

  /** `reach` is how far it goes from the middle. */
  finish([x, z]: Spot, reach: number): void {
    const { geometry } = this.mesh;
    geometry.setDrawRange(0, this.#count);
    for (const attribute of [this.#places, this.#colours]) attribute.needsUpdate = true;
    geometry.boundingSphere?.center.set(x, this.#ground.heightAt(x, z), z);
    if (geometry.boundingSphere) geometry.boundingSphere.radius = 2 * reach;
  }

  #corner([x, z]: Spot, { hex, light }: Paint): void {
    if (this.#count === this.#places.count) return;
    colour.setHex(hex);
    this.#places.setXYZ(this.#count, x, this.#ground.heightAt(x, z) + LIFT_M, z);
    this.#colours.setXYZW(this.#count, colour.r, colour.g, colour.b, light);
    this.#count++;
  }
}
