/** All copies of one aircraft. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { Carriers } from "../joints.ts";
import { around, place } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { Aircraft, bend, type Flies, type Pose, STILL_AFTER } from "./aircraft.ts";

const HOW: Readonly<Record<string, Flies>> = {
  flock: { leans: { speed: 0.03, change: 0.06, most: 0.8 }, sways: 0.35, dives: true },
  lifter: { leans: { speed: 0.012, change: 0.02, most: 0.15 }, sways: 0.12 },
};
const USUAL: Flies = { leans: { speed: 0.03, change: 0.035, most: 0.4 }, sways: 0.18 };

/** All of it moves together. */
function inOnePiece(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const { count } = geometry.getAttribute("position");
  const carriers = new Carriers(count);
  for (let i = 0; i < count; i++) {
    carriers.add(0, 1);
    carriers.finish(i);
  }
  carriers.attach(geometry);
  return geometry;
}

export class AircraftFigures extends Figures<Pose> {
  readonly stillAfter = STILL_AFTER;
  readonly #how: Flies;

  constructor(
    model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    super(inOnePiece(geometry), map, paint, 1, most);
    this.#how = HOW[model] ?? USUAL;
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
    bend(out, offset, pose, this.tall / 2);
  }

  override height({ up }: Pose): number {
    return up;
  }

  /** Below its middle. */
  override muzzle(copy: number): THREE.Vector3 {
    return this.carried(copy, 0, [0, 0, 0]);
  }
}
