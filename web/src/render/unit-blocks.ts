/**
 * Simple shapes with colours of their own, for units that have no model yet:
 * whole machines, or what somebody wears over the model of another.
 */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { faceted } from "./block-builder.ts";
import type { Spot } from "./joints.ts";

/** Or the colour of whoever it belongs to. */
export type Coat = number | "team";

/** What somebody wears over the model of a soldier, and carries in place of its weapon. */
export interface Gear {
  blocks: () => THREE.BufferGeometry;
  /** The bones of what is left out of the model. */
  without: readonly number[];
}

/** What the material makes of a point: its texture, its own colour, or that of the team. */
export const [TEXTURE, OWN, TEAM] = [0, 1, 2];
/** Under the paint of the team, so that it comes out as bright as elsewhere. */
const PRIMER = 0.2;

const UP = new THREE.Vector3(0, 1, 0);
const YELLOW = 0xc9a02c;
const BLACK = 0x1c1a16;

export class UnitBlocks {
  readonly #shapes: THREE.BufferGeometry[] = [];
  #bone = 0;

  /** What comes next moves with this bone. */
  on(bone: number): this {
    this.#bone = bone;
    return this;
  }

  put(shape: THREE.BufferGeometry, coat: Coat): this {
    const block = faceted(shape);
    const points = block.getAttribute("position").count;
    const { r, g, b } =
      coat === "team" ? new THREE.Color(PRIMER, PRIMER, PRIMER) : new THREE.Color(coat);
    const same = (...numbers: number[]) => {
      const all = Float32Array.from({ length: points * numbers.length }, (_, i) => {
        return numbers[i % numbers.length] ?? 0;
      });
      return new THREE.BufferAttribute(all, numbers.length);
    };
    block.setAttribute("uv", same(0, 0));
    block.setAttribute("boneIds", same(this.#bone, 0, 0, 0));
    block.setAttribute("boneShares", same(1, 0, 0, 0));
    block.setAttribute("tint", same(r, g, b, coat === "team" ? TEAM : OWN));
    this.#shapes.push(block);
    return this;
  }

  /** `at` is its middle. Leaning ahead, turning right and rolling right are positive. */
  box(size: Spot, at: Spot, coat: Coat, [pitch, yaw, roll]: Spot = [0, 0, 0]): this {
    const turn = new THREE.Euler(-pitch, -yaw, -roll, "YXZ");
    const box = new THREE.BoxGeometry(...size).applyMatrix4(
      new THREE.Matrix4().makeRotationFromEuler(turn),
    );
    return this.put(box.translate(...at), coat);
  }

  tube(from: Spot, to: Spot, radius: number, coat: Coat, sides = 8, end = radius): this {
    const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
    const way = b.clone().sub(a);
    const tube = new THREE.CylinderGeometry(end, radius, way.length(), sides);
    tube.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, way.normalize()));
    return this.put(tube.translate(...a.add(b).multiplyScalar(0.5).toArray()), coat);
  }

  /** Yellow and black in turn along its width. */
  hazard([width, high, deep]: Spot, [x, y, z]: Spot, stripes = 6): this {
    const each = width / stripes;
    for (let i = 0; i < stripes; i++) {
      const at: Spot = [x - width / 2 + each * (i + 0.5), y, z];
      this.box([each, high, deep], at, i % 2 ? BLACK : YELLOW);
    }
    return this;
  }

  finish(): THREE.BufferGeometry {
    return mergeGeometries(this.#shapes);
  }
}

/**
 * Puts blocks on a model that has its bones by now. What hangs on the bones in
 * `without` is left out of the model: somebody else's weapon.
 */
export function dress(
  model: THREE.BufferGeometry,
  blocks: THREE.BufferGeometry,
  without: readonly number[] = [],
): THREE.BufferGeometry {
  const [ids, shares] = [model.getAttribute("boneIds"), model.getAttribute("boneShares")];
  const points = model.getAttribute("position").count;
  const gone = (i: number) => shares.getX(i) > 0.5 && without.includes(ids.getX(i));
  const faces = Array.from(model.getIndex()?.array ?? []);
  const kept: number[] = [];
  for (let t = 0; t < faces.length; t += 3) {
    const corners = faces.slice(t, t + 3);
    if (!corners.some(gone)) kept.push(...corners);
  }
  const bare = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "uv", "boneIds", "boneShares"]) {
    const known = model.getAttribute(name);
    // The file has them in whatever form is smallest.
    const plain = new Float32Array(known.count * known.itemSize);
    for (let i = 0; i < known.count; i++) {
      for (let k = 0; k < known.itemSize; k++) {
        plain[i * known.itemSize + k] = known.getComponent(i, k);
      }
    }
    bare.setAttribute(name, new THREE.BufferAttribute(plain, known.itemSize));
  }
  bare.setAttribute("tint", new THREE.BufferAttribute(new Float32Array(points * 4), 4));
  bare.setIndex(kept);
  return mergeGeometries([bare, blocks]);
}
