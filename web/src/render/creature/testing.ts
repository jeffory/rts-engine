/** Lets tests bend the real creature without a graphics card. */

import type * as THREE from "three";
import type { Spot } from "../joints.ts";
import { bent, carry, loadGeometry } from "../testing.ts";
import { BONE_NUMBERS, bend, type Ground, type Pose } from "./pose.ts";
import { ARM, FRONT, giveJoints, HIND } from "./rig.ts";

export const PARTS = ["body", "legs", "feet", "arms", "blades"] as const;
type Part = (typeof PARTS)[number];
export interface Point {
  part: Part;
  x: number;
  y: number;
  z: number;
}

const FEET: readonly number[] = [FRONT[0] + 2, FRONT[1] + 2, HIND[0] + 3, HIND[1] + 3];
const BLADES: readonly number[] = [ARM[0] + 2, ARM[1] + 2];
export function partOf(bone: number): Part {
  if (bone < FRONT[0]) return "body";
  if (bone >= ARM[0]) return BLADES.includes(bone) ? "blades" : "arms";
  return FEET.includes(bone) ? "feet" : "legs";
}

const LEVEL: Ground = () => 0;

/** The model, which can be bent into a pose. */
export class Specimen {
  readonly geometry: THREE.BufferGeometry;
  readonly #bones = new Float32Array(BONE_NUMBERS);

  private constructor(geometry: THREE.BufferGeometry) {
    this.geometry = geometry;
    giveJoints(geometry);
  }

  static async catch(): Promise<Specimen> {
    return new Specimen(await loadGeometry("creature"));
  }

  /** Where every point of the surface ends up. */
  points(pose: Pose, ground = LEVEL): Point[] {
    bend(this.#bones, 0, pose, ground);
    return bent(this.geometry, this.#bones).map(({ bone, x, y, z }) => {
      return { part: partOf(bone), x, y, z };
    });
  }

  /** How low the points of every part are. Bending takes long, so this does it once. */
  lows(pose: Pose, ground = LEVEL): Record<Part, number> {
    const lows = {
      body: Infinity,
      legs: Infinity,
      feet: Infinity,
      arms: Infinity,
      blades: Infinity,
    };
    for (const { part, y } of this.points(pose, ground)) lows[part] = Math.min(lows[part], y);
    return lows;
  }

  /** How low the points of some part are. */
  low(part: Part, pose: Pose, ground = LEVEL): number {
    return this.lows(pose, ground)[part];
  }

  /** Where a bone takes a point of the model. */
  joint(bone: number, point: Spot, pose: Pose, ground = LEVEL): [x: number, y: number, z: number] {
    bend(this.#bones, 0, pose, ground);
    return carry(this.#bones, bone, point);
  }
}
