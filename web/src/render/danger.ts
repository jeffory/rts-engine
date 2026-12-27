/**
 * Marks a grenade that comes down beside people of the player's: a red ring as
 * wide as its blast, and one in it that closes in until it goes off.
 */

import * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";
import { ownerIn, Thrown } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks } from "./ground-marks.ts";
import { ring } from "./rings.ts";
import { type Flying, releaseOf } from "./thrown.ts";

const RED = 0xff7146;
/** Somebody this close to the edge of the blast has to know too. */
const NEAR_M = 0.6;
/** Smaller than this it would be a dot. */
const LEAST = 0.08;

/** Where one is marked, and how far the inner ring is closed. */
export interface Danger {
  x: number;
  z: number;
  /** Of the blast, in metres. */
  radius: number;
  /** From 1 as it leaves the hand to 0 as it goes off. */
  left: number;
}

export class DangerMarks {
  readonly object: THREE.Group;
  /** What is marked now. */
  shown: readonly Danger[] = [];
  readonly #lines: GroundMarks;
  readonly #ground: TerrainField;
  readonly #player: number;
  /** Once one is marked, it stays so, even if they have all run away. */
  readonly #marked = new WeakSet<Flying>();

  constructor(ground: TerrainField, player: number) {
    [this.#ground, this.#player] = [ground, player];
    this.#lines = new GroundMarks(dashShape(), ground, 1024, 0.95);
    this.#lines.object.renderOrder = 6;
    this.object = new THREE.Group().add(this.#lines.object);
  }

  /** Call once per drawn frame. `blastOf` is in metres. */
  update(flying: readonly Flying[], frame: Frame, blastOf: (weapon: number) => number): void {
    const shown: Danger[] = [];
    for (const one of flying) {
      const { event, own, ago, to } = one;
      const starts = event.entity < 0 ? event.seconds : releaseOf(event);
      // Our own people know of theirs, and wait outside of the blast.
      if (event.what !== Thrown.Grenade || own || ago < starts) continue;
      const radius = blastOf(event.weapon);
      if (!this.#marked.has(one)) {
        if (!this.#isBeside(frame, to, radius + NEAR_M)) continue;
        this.#marked.add(one);
      }
      const release = releaseOf(event);
      const left = 1 - (ago - release) / (event.bursts - release);
      shown.push({ x: to.x, z: to.z, radius, left });
    }
    if (shown.length === 0 && this.shown.length === 0) return;
    this.shown = shown;
    this.#lines.start();
    for (const at of shown) {
      ring(this.#lines, this.#ground, at, at.radius, 0.2, RED);
      if (at.left > LEAST) ring(this.#lines, this.#ground, at, at.radius * at.left, 0.11, RED);
    }
    this.#lines.finish();
  }

  #isBeside(frame: Frame, { x, z }: { x: number; z: number }, reach: number): boolean {
    for (let i = 0; i < frame.count; i++) {
      if (ownerIn(frame.packed[i] ?? 0) !== this.#player) continue;
      if (Math.hypot((frame.x[i] ?? 0) - x, (frame.z[i] ?? 0) - z) < reach) return true;
    }
    return false;
  }
}
