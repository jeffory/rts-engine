/**
 * Per-instance numbers for things that are thrown out once and then move by
 * themselves on the graphics card. When it is full the oldest are replaced.
 */

import * as THREE from "three";

export class BurstBuffer {
  readonly geometry = new THREE.InstancedBufferGeometry();
  readonly #attributes: THREE.InstancedBufferAttribute[];
  readonly #capacity: number;
  #next = 0;

  /** Every instance gets four numbers for each of the names. */
  constructor(shape: THREE.BufferGeometry, names: readonly string[], capacity: number) {
    this.#capacity = capacity;
    this.geometry.index = shape.index;
    for (const [name, attribute] of Object.entries(shape.attributes)) {
      this.geometry.setAttribute(name, attribute);
    }
    this.#attributes = names.map((name) => {
      const attribute = new THREE.InstancedBufferAttribute(new Float32Array(4 * capacity), 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      this.geometry.setAttribute(name, attribute);
      return attribute;
    });
    this.geometry.instanceCount = capacity;
  }

  /** Four numbers for each name, in the same order. */
  add(...values: readonly (readonly [number, number, number, number])[]): void {
    const at = this.#next;
    this.#next = (at + 1) % this.#capacity;
    this.#attributes.forEach((attribute, i) => {
      attribute.setXYZW(at, ...(values[i] ?? [0, 0, 0, 0]));
      attribute.addUpdateRange(4 * at, 4);
      attribute.needsUpdate = true;
    });
  }

  /** Makes everything vanish. */
  clear(): void {
    for (const attribute of this.#attributes) {
      attribute.array.fill(0);
      attribute.clearUpdateRanges();
      attribute.needsUpdate = true;
    }
  }
}
