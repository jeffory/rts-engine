/** Lets tests bend the real soldiers without a graphics card. */

import type * as THREE from "three";
import type { Spot } from "../joints.ts";
import { bent, carry, loadGeometry } from "../testing.ts";
import { bend, boneNumbers, type Pose } from "./pose.ts";
import { BARRELS, giveJoints, LEFT_ARM, LEFT_LEG, type Rig, TOOL, WEAPON } from "./rig.ts";

export const MODELS = [
  "rifleman",
  "engineer",
  "launcher",
  "minigunner",
  "mortar",
  "hand",
  "driller",
  "rigger",
] as const;

export const PARTS = ["legs", "weapon", "tool", "arms", "body"] as const;
type Part = (typeof PARTS)[number];
export interface Point {
  part: Part;
  x: number;
  y: number;
  z: number;
}

function partOf(bone: number): Part {
  if (bone === WEAPON || bone === BARRELS) return "weapon";
  if (bone === TOOL) return "tool";
  return bone >= LEFT_ARM ? "arms" : bone >= LEFT_LEG ? "legs" : "body";
}

/** A model that can be bent into a pose. */
export class Mannequin {
  readonly rig: Rig;
  readonly geometry: THREE.BufferGeometry;
  readonly #bones: Float32Array;

  private constructor(model: string, geometry: THREE.BufferGeometry) {
    this.geometry = geometry;
    this.rig = giveJoints(model, geometry);
    this.#bones = new Float32Array(boneNumbers(this.rig));
  }

  static async of(model: string): Promise<Mannequin> {
    return new Mannequin(model, await loadGeometry(model));
  }

  /** Where every point of the surface ends up. */
  points(pose: Pose, ground: (right: number, ahead: number) => number = () => 0): Point[] {
    bend(this.#bones, 0, this.rig, pose, ground);
    return bent(this.geometry, this.#bones).map(({ bone, x, y, z }) => {
      return { part: partOf(bone), x, y, z };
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
