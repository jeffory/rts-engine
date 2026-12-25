/** All copies of one soldier model, each in a pose of its own, in one draw call. */

import * as THREE from "three";
import { prepareInstances, uploadInstances } from "../instances.ts";
import {
  boneTexture,
  type Paint,
  shadowMaterial,
  unitMaterial,
  uploadBones,
} from "../unit-material.ts";
import { MANNERS, type Manner } from "./moves.ts";
import { BONE_NUMBERS } from "./pose.ts";
import { ARMS, giveJoints, type Rig } from "./rig.ts";

export class Figures {
  readonly mesh: THREE.InstancedMesh;
  readonly rig: Rig;
  readonly manner: Manner;
  readonly #texture: THREE.DataTexture;
  readonly #bones: Float32Array;

  constructor(
    model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    const manner = MANNERS[model];
    if (!manner) throw new Error(`nobody decided how a ${model} moves`);
    this.manner = manner;
    this.rig = giveJoints(model, geometry);
    this.#texture = boneTexture(most);
    this.#bones = this.#texture.image.data as Float32Array;
    this.mesh = new THREE.InstancedMesh(geometry, unitMaterial(map, paint, this.#texture), most);
    this.mesh.customDepthMaterial = shadowMaterial(this.#texture);
    prepareInstances(this.mesh);
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }

  /**
   * Adds a copy where `matrix` says. `write` puts its bones into an array from
   * some index. Returns its number, or nothing if there is no room.
   */
  add(
    matrix: THREE.Matrix4,
    colour: THREE.Color,
    write: (out: Float32Array, offset: number) => void,
  ): number | undefined {
    const copy = this.mesh.count;
    if (copy === this.mesh.instanceMatrix.count) return undefined;
    this.mesh.setMatrixAt(copy, matrix);
    this.mesh.setColorAt(copy, colour);
    write(this.#bones, copy * BONE_NUMBERS);
    this.mesh.count++;
    return copy;
  }

  upload(): void {
    uploadInstances(this.mesh);
    uploadBones(this.#texture, this.mesh.count);
  }

  /** The bones of a copy, to use again. */
  bonesOf(copy: number): Float32Array {
    return this.#bones.slice(copy * BONE_NUMBERS, (copy + 1) * BONE_NUMBERS);
  }

  /** Where the muzzle of a copy is in the world. Nothing for those without a gun. */
  muzzle(copy: number): THREE.Vector3 | undefined {
    if (!this.rig.muzzle) return undefined;
    const [x, y, z] = this.rig.muzzle;
    const row = (axis: number) => {
      const at = copy * BONE_NUMBERS + ARMS * 12 + axis * 4;
      const [a = 0, b = 0, c = 0, d = 0] = this.#bones.subarray(at, at + 4);
      return a * x + b * y + c * z + d;
    };
    this.mesh.getMatrixAt(copy, placed);
    return new THREE.Vector3(row(0), row(1), row(2)).applyMatrix4(placed);
  }
}

const placed = new THREE.Matrix4();
