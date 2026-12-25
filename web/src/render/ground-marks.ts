/** Flat marks painted on the ground: rings, dashes and dots. */

import * as THREE from "three";
import type { TerrainField } from "../terrain/field.ts";
import { prepareInstances, uploadInstances } from "./instances.ts";

/** Distance over which the slope under a mark is measured. */
const REACH_M = 0.5;
const LIFT_M = 0.12;

const [side, up, back] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const matrix = new THREE.Matrix4();
const colour = new THREE.Color();

/** Many copies of one shape. Refill it whenever something moved. */
export class GroundMarks {
  readonly object: THREE.InstancedMesh;
  readonly #ground: TerrainField;

  /** The shape lies in the x-z plane, with its front towards -z. */
  constructor(shape: THREE.BufferGeometry, ground: TerrainField, capacity: number, opacity = 1) {
    const material = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity,
      depthWrite: false,
      toneMapped: false,
      fog: false,
      side: THREE.DoubleSide,
      // Or Three.js would draw the back and the front one after the other.
      forceSinglePass: true,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.object = new THREE.InstancedMesh(shape, material, capacity);
    prepareInstances(this.object);
    this.#ground = ground;
    this.start();
    this.finish();
  }

  start(): void {
    this.object.count = 0;
  }

  /**
   * `heading` is in radians, clockwise from north. With `y` it hangs level at
   * that height, and does not lie on the ground.
   */
  add(
    x: number,
    z: number,
    heading: number,
    width: number,
    length: number,
    hex: number,
    y?: number,
  ): void {
    const { object } = this;
    if (object.count === object.instanceMatrix.count) return;
    const h = (dx: number, dz: number) => this.#ground.heightAt(x + dx, z + dz);
    up.set(h(-REACH_M, 0) - h(REACH_M, 0), 2 * REACH_M, h(0, -REACH_M) - h(0, REACH_M));
    // Beside a wall the slope says nothing useful.
    if (y !== undefined || up.x ** 2 + up.z ** 2 > 2) up.set(0, 1, 0);
    up.normalize();
    back.set(-Math.sin(heading), 0, Math.cos(heading));
    side.crossVectors(up, back).normalize();
    back.crossVectors(side, up);
    matrix.makeBasis(side.multiplyScalar(width), up, back.multiplyScalar(length));
    matrix.setPosition(x, (y ?? h(0, 0)) + LIFT_M, z);
    object.setMatrixAt(object.count, matrix);
    object.setColorAt(object.count, colour.setHex(hex));
    object.count++;
  }

  finish(): void {
    uploadInstances(this.object);
  }
}

export function ringShape(inner: number, outer: number): THREE.BufferGeometry {
  return new THREE.RingGeometry(inner, outer, 28).rotateX(-Math.PI / 2);
}

/** An arrowhead as long and as wide as 1, with its point at the origin. */
export function headShape(): THREE.BufferGeometry {
  const shape = new THREE.Shape([
    new THREE.Vector2(0, 0),
    new THREE.Vector2(-0.5, -1),
    new THREE.Vector2(0, -0.68),
    new THREE.Vector2(0.5, -1),
  ]);
  return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2);
}

export function dashShape(): THREE.BufferGeometry {
  return new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
}
