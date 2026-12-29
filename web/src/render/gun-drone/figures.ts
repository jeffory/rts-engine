/** All copies of the gun drone, and what is seen of their blades. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { around, place } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { blurOf } from "./blur.ts";
import { bend, GunDrone, type Pose, STILL_AFTER } from "./gun-drone.ts";
import { BONES, GUNS, MUZZLES } from "./rig.ts";

type Ground = (right: number, ahead: number) => number;

export class GunDroneFigures extends Figures<Pose> {
  readonly stillAfter = STILL_AFTER;
  readonly #blur: THREE.InstancedMesh;

  constructor(
    _model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    super(geometry, map, paint, BONES, most);
    this.#blur = blurOf(this.mesh, this.skeletons);
    this.mesh.add(this.#blur);
  }

  cast(id: number): GunDrone {
    return new GunDrone(id);
  }

  /** It is level however the ground is. How high it is says its pose. */
  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    { x, z, above, heading }: Standing,
  ): Ground {
    place(out, ground, { footing: 0 }, heading, x, above, z);
    return around(ground, heading, x, z);
  }

  protected bend(out: Float32Array, offset: number, pose: Pose): void {
    bend(out, offset, pose);
  }

  override upload(): void {
    super.upload();
    this.#blur.count = this.mesh.count;
  }

  override height({ up }: Pose): number {
    return up;
  }

  override muzzle(copy: number, barrel = 0): THREE.Vector3 {
    return this.carried(copy, GUNS + barrel, MUZZLES[barrel] ?? MUZZLES[0]);
  }
}
