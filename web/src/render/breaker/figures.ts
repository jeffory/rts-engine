/** All copies of the breaker. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { standOn } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { Breaker, bend, type Pose, STILL_AFTER } from "./breaker.ts";
import type { Ground } from "./pose.ts";
import { BONES, giveJoints } from "./rig.ts";

/** Its feet and hammers follow the ground up to here, and beyond the second that is a wall. */
const [FOLLOWS_M, WALL_M] = [0.45, 1];

export class BreakerFigures extends Figures<Pose> {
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

  cast(id: number): Breaker {
    return new Breaker(id);
  }

  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    standing: Standing,
    pose: Pose,
  ): Ground {
    const { x, z, heading } = standing;
    const [dx, dz] = [-Math.sin(heading) * pose.back, Math.cos(heading) * pose.back];
    const there = { ...standing, x: x + dx, z: z + dz };
    return standOn(out, ground, there, pose, FOLLOWS_M, WALL_M);
  }

  protected bend(out: Float32Array, offset: number, pose: Pose, under: Ground): void {
    bend(out, offset, pose, under);
  }
}
