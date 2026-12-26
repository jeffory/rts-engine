/** All copies of the ammunition drone. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { step } from "../joints.ts";
import { around, place } from "../place.ts";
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

  /** Upright, whatever the slope, so that a step is as long on the ground as in its pose. */
  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    { x, z, above, heading, level }: Standing,
    { climb, bank }: Pose,
  ): Ground {
    place(out, ground, { footing: 0 }, heading, x, above, z);
    if (level) return () => 0;
    const higher = around(ground, heading, x, z, ground.belowWreck(x, z) + above);
    return (right, ahead) => {
      const slope = climb * ahead + bank * right;
      const off = higher(right, ahead) - slope;
      return slope + off * (1 - step(FOLLOWS_M, WALL_M, Math.abs(off)));
    };
  }

  protected bend(out: Float32Array, offset: number, pose: Pose, under: Ground): void {
    bend(out, offset, pose, under);
  }
}
