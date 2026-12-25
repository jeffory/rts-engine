/** All copies of the creature. */

import type * as THREE from "three";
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

  constructor(
    _model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    super(geometry, map, paint, BONES, most);
    giveJoints(geometry);
  }

  cast(id: number): Creature {
    return new Creature(id);
  }

  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    { x, z, above, heading }: Standing,
    pose: Pose,
  ): Ground {
    tilt(out, pose, heading, x, ground.belowWreck(x, z) + above, z);
    return uneven(out, ground);
  }

  protected bend(out: Float32Array, offset: number, pose: Pose, under: Ground): void {
    bend(out, offset, pose, under);
  }
}
