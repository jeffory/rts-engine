/** All copies of the latcher, the quillback or the burster. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { standOn } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { BeastActor, bend, type Pose, STILL_AFTER } from "./beast.ts";
import type { Ground } from "./pose.ts";
import { BEASTS, type Beast, BONES, giveJoints, type Kind, PART } from "./rig.ts";

/** Its feet follow the ground up to here, and beyond the second that is a wall. */
const [FOLLOWS_M, WALL_M] = [0.35, 0.8];

export class BeastFigures extends Figures<Pose> {
  readonly stillAfter = STILL_AFTER;
  readonly #kind: Kind;
  readonly #beast: Beast;

  constructor(
    model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    if (!(model in BEASTS)) throw new Error(`nobody measured the joints of ${model}`);
    const kind = model as Kind;
    giveJoints(geometry, BEASTS[kind]);
    super(geometry, map, paint, BONES, most);
    this.#kind = kind;
    this.#beast = BEASTS[kind];
  }

  cast(id: number): BeastActor {
    return new BeastActor(id, this.#kind);
  }

  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    standing: Standing,
    pose: Pose,
  ): Ground {
    return standOn(out, ground, standing, pose, FOLLOWS_M, WALL_M);
  }

  protected bend(out: Float32Array, offset: number, pose: Pose, under: Ground): void {
    bend(out, offset, pose, { beast: this.#beast, ground: under });
  }

  override muzzle(copy: number): THREE.Vector3 | undefined {
    return this.#beast.muzzle && this.carried(copy, PART, this.#beast.muzzle);
  }
}
