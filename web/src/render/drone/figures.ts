/** All copies of the ammunition drone. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { standOn } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { bend, DEATH_SECONDS, Drone, type Ground, type Pose } from "./drone.ts";
import { BONES, giveParts } from "./rig.ts";

/** A foot follows the ground up to here, and beyond the second that is a wall. */
const [FOLLOWS_M, WALL_M] = [0.2, 0.5];

export class DroneFigures extends Figures<Pose> {
  readonly stillAfter = DEATH_SECONDS;

  constructor(
    _model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    giveParts(geometry);
    super(geometry, map, paint, BONES, most);
  }

  cast(id: number): Drone {
    return new Drone(id);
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
