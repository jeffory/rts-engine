/** All copies of one aircraft. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { around, place } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { Aircraft, bend, type Flies, type Pose, STILL_AFTER } from "./aircraft.ts";
import { BODY, bonesIn, FLIERS, type Flier, giveWings } from "./rig.ts";

const HOW: Readonly<Record<string, Flies>> = {
  gunship: { leans: { speed: 0.03, change: 0.035, most: 0.4 }, sways: 0.18 },
  flock: { leans: { speed: 0.03, change: 0.06, most: 0.8 }, sways: 0.35, dives: true },
  lifter: { leans: { speed: 0.012, change: 0.02, most: 0.15 }, sways: 0.12 },
};

export class AircraftFigures extends Figures<Pose> {
  readonly stillAfter = STILL_AFTER;
  readonly #how: Flies;
  readonly #flier: Flier;

  constructor(
    model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    const [how, flier] = [HOW[model], FLIERS[model]];
    if (!how || !flier) throw new Error(`nobody measured how ${model} flies`);
    if (flier.wing) giveWings(geometry);
    super(geometry, map, paint, bonesIn(flier), most);
    this.#how = how;
    this.#flier = flier;
  }

  cast(id: number): Aircraft {
    return new Aircraft(id, this.#how);
  }

  /** It is level however the ground is. How high it is says its pose. */
  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    { x, z, above, heading }: Standing,
  ): (right: number, ahead: number) => number {
    place(out, ground, { footing: 0 }, heading, x, above, z);
    return around(ground, heading, x, z);
  }

  protected bend(out: Float32Array, offset: number, pose: Pose): void {
    bend(out, offset, pose, { middle: this.tall / 2, flier: this.#flier });
  }

  override height({ up }: Pose): number {
    return up;
  }

  override muzzle(copy: number, barrel = 0): THREE.Vector3 {
    const { muzzles } = this.#flier;
    return this.carried(copy, BODY, muzzles[barrel % muzzles.length] ?? [0, 0, 0]);
  }
}
