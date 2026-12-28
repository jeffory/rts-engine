/** All copies of the creature. */

import * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { tilt, uneven } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { Creature } from "./creature.ts";
import { DEATH_SECONDS } from "./moves.ts";
import { bend, type Ground, type Pose } from "./pose.ts";
import { BONES, giveJoints } from "./rig.ts";

export class CreatureFigures extends Figures<Pose> {
  readonly stillAfter = DEATH_SECONDS;
  readonly #size: number;
  readonly #scale = new THREE.Vector3();

  constructor(
    _model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    super(geometry, map, paint, BONES, most);
    giveJoints(geometry);
    this.#size = paint.size ?? 1;
  }

  cast(id: number): Creature {
    return new Creature(id, this.#size);
  }

  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    { x, z, above, heading }: Standing,
    pose: Pose,
  ): Ground {
    tilt(out, pose, heading, x, ground.belowWreck(x, z) + above, z);
    if (this.#size === 1) return uneven(out, ground);
    out.scale(this.#scale.setScalar(this.#size));
    const higher = uneven(out, ground);
    return (right, ahead) => higher(right, ahead) / this.#size;
  }

  protected bend(out: Float32Array, offset: number, pose: Pose, under: Ground): void {
    bend(out, offset, pose, under);
  }
}
