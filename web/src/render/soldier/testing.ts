/** Lets tests bend the real soldiers without a graphics card. */

import type * as THREE from "three";
import type { Spot } from "../joints.ts";
import { bent, carry, loadGeometry } from "../testing.ts";
import { BONE_NUMBERS, bend, type Pose } from "./pose.ts";
import { ARMS, giveJoints, LEFT_LEG, type Rig } from "./rig.ts";

export const MODELS = ["rifleman", "engineer", "gunner", "mortar"] as const;

type Part = "legs" | "arms" | "body";
export interface Point {
  part: Part;
  x: number;
  y: number;
  z: number;
}

/** A model that can be bent into a pose. */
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
    return bent(this.geometry, this.#bones).map(({ bone, x, y, z }) => {
      const part: Part = bone >= LEFT_LEG ? "legs" : bone === ARMS ? "arms" : "body";
      return { part, x, y, z };
    });
  }

  /** Where a bone takes a point of the model. */
  joint(
    bone: number,
    point: Spot,
    pose: Pose,
    ground: (right: number, ahead: number) => number = () => 0,
  ): [x: number, y: number, z: number] {
    bend(this.#bones, 0, this.rig, pose, ground);
    return carry(this.#bones, bone, point);
  }
}
