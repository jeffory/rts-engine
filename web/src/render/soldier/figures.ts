/** All copies of one soldier model. */

import type * as THREE from "three";
import type { TerrainField } from "../../terrain/field.ts";
import { Figures, type Standing } from "../figures.ts";
import { place, underfoot, WALL_M } from "../place.ts";
import type { Paint } from "../unit-material.ts";
import { depthOf, type Kit, withKit, withPlanks, withRocket, wornBy } from "./kit.ts";
import { FALL_SECONDS, MANNERS, type Manner } from "./moves.ts";
import { bend, type Pose } from "./pose.ts";
import { bonesIn, giveJoints, RIGHT_ARM, type Rig, WEAPON } from "./rig.ts";
import { Soldier } from "./soldier.ts";

/** Models with pieces that not everybody wears. */
const KITTED: Partial<Record<string, typeof withKit>> = {
  rifleman: withKit,
  minigunner: withKit,
  launcher: withRocket,
  engineer: withPlanks,
};
/** Those who lie down follow the slope, measured this far out. */
const LYING_FOOTING = 0.8;

export class SoldierFigures extends Figures<Pose> {
  readonly stillAfter = FALL_SECONDS;
  readonly #rig: Rig;
  readonly #manner: Manner;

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
    super(KITTED[model]?.(geometry) ?? geometry, map, paint, bonesIn(rig), most);
    this.#manner = manner;
    this.#rig = rig;
  }

  override cast(id: number, kit?: Kit): Soldier {
    const wears = kit ? wornBy(id, kit) : 0;
    const pack = kit === "planks" ? this.#manner.pack : Math.max(this.#manner.pack, depthOf(wears));
    return new Soldier(id, this.#rig, { ...this.#manner, pack }, wears);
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
