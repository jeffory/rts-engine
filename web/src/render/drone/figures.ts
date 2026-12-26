/** All copies of the drone. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { tilt } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { BONES, bend, Drone, giveJoints, type Pose, STILL_AFTER } from "./drone.ts";

export class DroneFigures extends Figures<Pose> {
  readonly stillAfter = STILL_AFTER;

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

  cast(id: number): Drone {
    return new Drone(id);
  }

  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    { x, z, above, heading }: Standing,
    pose: Pose,
  ): () => number {
    tilt(out, pose, heading, x, ground.belowWreck(x, z) + above, z);
    return () => 0;
  }

  protected bend(out: Float32Array, offset: number, pose: Pose): void {
    bend(out, offset, pose);
  }
}
