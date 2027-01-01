/** All copies of one soldier model. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { place, underfoot, WALL_M } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { withKit, wornBy } from "./kit.ts";
import { FALL_SECONDS, MANNERS, type Manner } from "./moves.ts";
import { bend, type Pose } from "./pose.ts";
import { bonesIn, giveJoints, RIGHT_ARM, type Rig, WEAPON } from "./rig.ts";
import { Soldier } from "./soldier.ts";

/** Models with pieces of kit that not everybody wears. */
const KITTED = new Set(["rifleman"]);
/** Those who lie down follow the slope, measured this far out. */
const LYING_FOOTING = 0.8;

export class SoldierFigures extends Figures<Pose> {
  readonly stillAfter = FALL_SECONDS;
  readonly #rig: Rig;
  readonly #manner: Manner;
  readonly #dressed: boolean;

  constructor(
    model: string,
    geometry: THREE.BufferGeometry,
    map: THREE.Texture | null,
    paint: Paint,
    most: number,
  ) {
    const manner = MANNERS[model];
    if (!manner) throw new Error(`nobody decided how a ${model} moves`);
    const rig = giveJoints(model, geometry);
    const dressed = KITTED.has(model);
    super(dressed ? withKit(geometry) : geometry, map, paint, bonesIn(rig), most);
    this.#manner = manner;
    this.#rig = rig;
    this.#dressed = dressed;
  }

  cast(id: number): Soldier {
    return new Soldier(id, this.#rig, this.#manner, this.#dressed ? wornBy(id) : 0);
  }

  protected settle(
    out: THREE.Matrix4,
    ground: TerrainField,
    { x, z, above, heading, level }: Standing,
    { pitch }: Pose,
  ): (right: number, ahead: number) => number {
    // Whoever lies down lies along the slope, so to them the ground is level.
    const lying = Math.min(1, Math.max(0, Math.abs(pitch) - 0.4) / 0.9);
    const stance = { footing: lying > 0 ? LYING_FOOTING : 0, share: lying, wall: WALL_M };
    place(out, ground, stance, heading, x, above, z);
    return underfoot(ground, heading, x, z, level ? 0 : 1 - lying);
  }

  protected bend(
    out: Float32Array,
    offset: number,
    pose: Pose,
    under: (right: number, ahead: number) => number,
  ): void {
    bend(out, offset, this.#rig, pose, under);
  }

  override muzzle(copy: number): THREE.Vector3 | undefined {
    return this.#rig.muzzle && this.carried(copy, WEAPON, this.#rig.muzzle);
  }

  override hand(copy: number): THREE.Vector3 {
    const { wrist, fingertips } = this.#rig.rightArm;
    const palm = wrist.map((v, axis) => (v + (fingertips[axis] ?? v)) / 2);
    return this.carried(copy, RIGHT_ARM + 2, palm);
  }
}
