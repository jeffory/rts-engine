/** All copies of the walker. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { around, place, tilt } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import type { Ground } from "./pose.ts";
import { BONES, GUN, MUZZLE } from "./rig.ts";
import { bend, type Pose, STILL_AFTER, Walker } from "./walker.ts";

const LEVEL = { climb: 0, bank: 0 };

export class WalkerFigures extends Figures<Pose> {
  readonly stillAfter = STILL_AFTER;

  constructor(
    _model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    super(geometry, map, paint, BONES, most);
  }

  cast(id: number): Walker {
    return new Walker(id);
  }

  /** Upright, over the banks of a trench and not down in it. Its feet find the ground below them. */
  protected settle(out: THREE.Matrix4, ground: TerrainField, standing: Standing): Ground {
    const { x, z, above, heading, rest } = standing;
    if (!rest) {
      place(out, ground, { footing: 0 }, heading, x, above, z);
      return around(ground, heading, x, z);
    }
    tilt(out, LEVEL, heading, x, rest.y + above, z);
    return around(ground, heading, x, z, rest.y);
  }

  protected bend(out: Float32Array, offset: number, pose: Pose, under: Ground): void {
    bend(out, offset, pose, under);
  }

  override muzzle(copy: number): THREE.Vector3 {
    return this.carried(copy, GUN, MUZZLE);
  }
}
