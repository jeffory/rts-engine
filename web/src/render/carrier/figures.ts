/** All copies of the brood carrier. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { standOn } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { bend, Carrier, type Pose, STILL_AFTER } from "./carrier.ts";
import type { Ground } from "./pose.ts";
import { BONES, giveJoints } from "./rig.ts";

/** Its feet follow the ground up to here, and beyond the second that is a wall. */
const [FOLLOWS_M, WALL_M] = [0.45, 1];

export class CarrierFigures extends Figures<Pose> {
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

  cast(id: number): Carrier {
    return new Carrier(id);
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
