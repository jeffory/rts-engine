/** All copies of the delver. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { standOn } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { bend, Delver, type Pose, STILL_AFTER } from "./delver.ts";
import type { Ground } from "./pose.ts";
import { BONES, giveJoints } from "./rig.ts";

/** Its feet and shovels follow the ground up to here, and beyond the second that is a wall. */
const [FOLLOWS_M, WALL_M] = [0.4, 0.9];

export class DelverFigures extends Figures<Pose> {
  readonly stillAfter = STILL_AFTER;

  constructor(
    _model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    giveJoints(geometry);
    super(geometry, map, paint, BONES, most);
  }

  cast(id: number): Delver {
    return new Delver(id);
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
    bend(out, offset, pose, under);
  }
}
