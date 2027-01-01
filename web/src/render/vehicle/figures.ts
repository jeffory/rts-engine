/** All copies of one vehicle model. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { place, STEEPEST, tilt } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { bonesIn, GUN, giveParts, type Rig } from "./rig.ts";
import { bend, DROPS_SECONDS, type Pose, Vehicle } from "./vehicle.ts";

/** Vehicles are heavy. Without this they seem to hover, as the sun is low. */
export const SETTLED_M = 0.09;

export class VehicleFigures extends Figures<Pose> {
  /** Nothing but an arm still moves on a wreck. */
  readonly stillAfter: number;
  readonly #rig: Rig | undefined;
  /** Nothing leans on what is steeper than it could drive over, as on a wall. */
  readonly #stance: { footing: number; wall: number };

  constructor(
    model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    look: Paint & { footing: number; rig?: Rig | undefined },
    most: number,
  ) {
    // What comes in parts has its bones already.
    const rig = look.rig ?? giveParts(model, geometry);
    super(geometry, map, look, bonesIn(rig), most);
    this.#rig = rig;
    this.stillAfter = rig?.arm ? DROPS_SECONDS : 0;
    this.#stance = { footing: look.footing, wall: STEEPEST * look.footing };
  }

  cast(): Vehicle {
    return new Vehicle(this.#rig);
  }

  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    { x, z, above, heading, rest }: Standing,
  ): () => number {
    if (rest) tilt(out, rest, heading, x, rest.y + above - SETTLED_M, z);
    else place(out, ground, this.#stance, heading, x, above - SETTLED_M, z);
    return () => 0;
  }

  protected bend(out: Float32Array, offset: number, pose: Pose): void {
    bend(out, offset, this.#rig, pose);
  }

  override muzzle(copy: number, barrel = 0): THREE.Vector3 | undefined {
    if (!this.#rig) return undefined;
    const { muzzle, muzzles = [muzzle] } = this.#rig;
    return this.carried(copy, GUN, muzzles[barrel % muzzles.length] ?? muzzle);
  }
}
