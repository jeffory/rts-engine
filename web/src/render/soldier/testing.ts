/** Lets tests bend the real models without a graphics card. */

import { fileURLToPath } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import * as THREE from "three";
import { BONE_NUMBERS, bend, type Pose } from "./pose.ts";
import { ARMS, giveJoints, LEFT_LEG, type Rig } from "./rig.ts";

export const MODELS = ["rifleman", "engineer", "gunner", "mortar"] as const;

export async function loadGeometry(model: string): Promise<THREE.BufferGeometry> {
  const path = fileURLToPath(new URL(`../../models/${model}.glb`, import.meta.url));
  const primitive = (await new NodeIO().read(path)).getRoot().listMeshes()[0]?.listPrimitives()[0];
  const points = primitive?.getAttribute("POSITION")?.getArray();
  const faces = primitive?.getIndices()?.getArray();
  if (!points || !faces) throw new Error(`${model} has no mesh`);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(Float32Array.from(points), 3));
  geometry.setIndex(Array.from(faces));
  return geometry;
}

type Part = "legs" | "arms" | "body";
export interface Point {
  part: Part;
  x: number;
  y: number;
  z: number;
}

/** A model that can be bent into a pose, the way the vertex shader does it. */
export class Mannequin {
  readonly rig: Rig;
  readonly geometry: THREE.BufferGeometry;
  readonly #bones = new Float32Array(BONE_NUMBERS);

  private constructor(model: string, geometry: THREE.BufferGeometry) {
    this.geometry = geometry;
    this.rig = giveJoints(model, geometry);
  }

  static async of(model: string): Promise<Mannequin> {
    return new Mannequin(model, await loadGeometry(model));
  }

  /** Where every point of the surface ends up. */
  points(pose: Pose, ground: (right: number, ahead: number) => number = () => 0): Point[] {
    bend(this.#bones, 0, this.rig, pose, ground);
    const at = this.geometry.getAttribute("position");
    const [ids, shares] = [
      this.geometry.getAttribute("boneIds"),
      this.geometry.getAttribute("boneShares"),
    ];
    return Array.from({ length: at.count }, (_, i) => {
      const rest: [number, number, number] = [at.getX(i), at.getY(i), at.getZ(i)];
      const out = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const share = shares.getComponent(i, k);
        if (share === 0) continue;
        const moved = this.#carry(ids.getComponent(i, k), rest);
        for (let axis = 0; axis < 3; axis++)
          out[axis] = (out[axis] ?? 0) + share * (moved[axis] ?? 0);
      }
      const bone = ids.getComponent(i, 0);
      const part: Part = bone >= LEFT_LEG ? "legs" : bone === ARMS ? "arms" : "body";
      const [x = 0, y = 0, z = 0] = out;
      return { part, x, y, z };
    });
  }

  /** Where a bone takes a point of the model. */
  joint(
    bone: number,
    point: readonly [number, number, number],
    pose: Pose,
    ground: (right: number, ahead: number) => number = () => 0,
  ): [x: number, y: number, z: number] {
    bend(this.#bones, 0, this.rig, pose, ground);
    return this.#carry(bone, point);
  }

  #carry(bone: number, [x, y, z]: readonly [number, number, number]): [number, number, number] {
    const row = (axis: number) => {
      const at = bone * 12 + axis * 4;
      const [a = 0, b = 0, c = 0, d = 0] = this.#bones.subarray(at, at + 4);
      return a * x + b * y + c * z + d;
    };
    return [row(0), row(1), row(2)];
  }
}
