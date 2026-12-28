/** Puts many shapes together as one mesh, and moves them by bones. */

import * as THREE from "three";

const [shift, off] = [new THREE.Matrix4(), new THREE.Vector3()];

/** out = scaled and turned about a point, and then moved. */
export function about(
  out: THREE.Matrix4,
  { x, y, z }: THREE.Vector3,
  turned: THREE.Quaternion,
  size: THREE.Vector3,
  by: THREE.Vector3,
): THREE.Matrix4 {
  out.compose(off.set(x, y, z).add(by), turned, size);
  return out.multiply(shift.makeTranslation(-x, -y, -z));
}

/** The way the shader wants it: three rows. */
export function write(out: Float32Array, at: number, { elements }: THREE.Matrix4): void {
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 4; column++) {
      out[at + 4 * row + column] = elements[4 * column + row] ?? 0;
    }
  }
}

/** Around a middle, half as wide and half as deep. */
export type Ends = readonly [x: number, z: number, halfWide: number, halfDeep: number];
/** So far away that no paint wears off. */
const NOWHERE: Ends = [0, 0, 99, 99];

export interface Look {
  paint: (y: number) => number;
  light: (x: number, y: number, z: number) => number;
  /** Skin is greyer than the sun makes it. */
  cool?: number;
  /** Where its paint ends, if it wears off there. */
  ends?: Ends;
}

/** Many shapes as one, with a bone for each of its points. */
export class Joined {
  readonly #numbers = {
    position: [] as number[],
    normal: [] as number[],
    uv: [] as number[],
    bone: [] as number[],
    tint: [] as number[],
    plate: [] as number[],
  };
  readonly #faces: number[] = [];

  add(shape: THREE.BufferGeometry, place: THREE.Matrix4, of: number, look: Look): THREE.Vector3[] {
    const { position, normal, uv, bone, tint, plate } = this.#numbers;
    const [at, facing, corner] = [
      shape.getAttribute("position"),
      shape.getAttribute("normal"),
      shape.getAttribute("uv"),
    ];
    const shade = shape.getAttribute("shade");
    const upright = new THREE.Matrix3().getNormalMatrix(place);
    const first = bone.length;
    const added: THREE.Vector3[] = [];
    for (let i = 0; i < at.count; i++) {
      const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
      const point = new THREE.Vector3(x, y, z).applyMatrix4(place);
      const out = new THREE.Vector3().fromBufferAttribute(facing, i).applyMatrix3(upright);
      position.push(...point.toArray());
      normal.push(...out.normalize().toArray());
      uv.push(corner.getX(i), corner.getY(i));
      const light = look.light(x, y, z) * (shade?.getX(i) ?? 1);
      tint.push(look.paint(y), light, look.cool ?? 0);
      plate.push(...(look.ends ?? NOWHERE));
      bone.push(of);
      added.push(point);
    }
    const faces = shape.getIndex()?.array ?? [];
    const mirrored = place.determinant() < 0;
    for (let t = 0; t < faces.length; t += 3) {
      const [a = 0, b = 0, c = 0] = [faces[t], faces[t + 1], faces[t + 2]];
      const three = mirrored ? [a, c, b] : [a, b, c];
      this.#faces.push(...three.map((i) => first + i));
    }
    return added;
  }

  /** All corners of all triangles so far, one after the other. */
  get points(): THREE.Vector3[] {
    return this.#faces.map((i) => new THREE.Vector3().fromArray(this.#numbers.position, 3 * i));
  }

  finish(): THREE.BufferGeometry {
    const { position, normal, uv, bone, tint, plate } = this.#numbers;
    const geometry = new THREE.BufferGeometry();
    const attach = (name: string, numbers: number[], size: number) =>
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(numbers, size));
    attach("position", position, 3);
    attach("normal", normal, 3);
    attach("uv", uv, 2);
    attach("tint", tint, 3);
    attach("plate", plate, 4);
    attach(
      "boneIds",
      bone.flatMap((one) => [one, 0, 0, 0]),
      4,
    );
    attach(
      "boneShares",
      bone.flatMap(() => [1, 0, 0, 0]),
      4,
    );
    geometry.setIndex(this.#faces);
    return geometry;
  }
}
