/**
 * Shows on the ground which side of a vehicle was hit, if the hit did more harm
 * there than it would have in front. A mark in front would say nothing new.
 */

import type * as THREE from "three";
import type { Frame } from "../sim/interpolator.ts";
import { type BattleEvent, kindIn, type WeakSide } from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import { dashShape, GroundMarks } from "./ground-marks.ts";

/** Behind is worse than from the side, and is wider as well as redder. */
const LOOKS = {
  side: { hex: 0xf0b040, width: 0.34 },
  back: { hex: 0xf0502a, width: 0.62 },
} as const;
const SHOWN_SECONDS = 1.7;
/** It jumps outwards this far, in this time, to be noticed. */
const JUMP_M = 0.9;
const JUMP_SECONDS = 0.16;
/** Between the vehicle and the arc. */
const ROOM_M = 1.1;
/** In a quarter of the circle, which the arc nearly fills. */
const DASHES = 7;
const SHARE = 0.86;
/** A vehicle drives this far at most between a hit and the picture of it. */
const NEAR_M = 1.5;
/** Only vehicles are wider than this. */
const WIDE_M = 1;

export interface Struck {
  entity: number;
  side: WeakSide;
  /** Where on the vehicle, in radians clockwise from its front. */
  turn: number;
}

/** What a shot did, if it hit a weak side. `radiusOf` is in metres. */
export function struckIn(
  event: BattleEvent,
  frame: Pick<Frame, "count" | "ids" | "packed" | "x" | "z" | "heading">,
  radiusOf: (kind: number) => number,
): Struck | undefined {
  if (event.type !== "shot" || !event.weak) return undefined;
  let [nearest, best] = [-1, NEAR_M];
  for (let i = 0; i < frame.count; i++) {
    if (radiusOf(kindIn(frame.packed[i] ?? 0)) < WIDE_M) continue;
    const away = Math.hypot((frame.x[i] ?? 0) - event.toX, (frame.z[i] ?? 0) - event.toZ);
    if (away < best) [nearest, best] = [i, away];
  }
  if (nearest < 0) return undefined;
  const entity = frame.ids[nearest] ?? 0;
  if (event.weak === "back") return { entity, side: "back", turn: Math.PI };
  const bearing = Math.atan2(event.x - event.toX, event.toZ - event.z);
  const right = Math.sin(bearing - (frame.heading[nearest] ?? 0)) > 0;
  return { entity, side: "side", turn: ((right ? 1 : -1) * Math.PI) / 2 };
}

export class WeakHits {
  readonly object: THREE.Object3D;
  readonly #ground: TerrainField;
  readonly #radiusOf: (kind: number) => number;
  readonly #marks: GroundMarks;
  #live: (Struck & { age: number })[] = [];

  constructor(ground: TerrainField, radiusOf: (kind: number) => number) {
    this.#ground = ground;
    this.#radiusOf = radiusOf;
    this.#marks = new GroundMarks(dashShape(), ground, 512, 0.95);
    this.object = this.#marks.object;
    // Not below the smoke of the hit itself.
    this.object.renderOrder = 5;
  }

  /** What is marked now, for tests. */
  get live(): readonly Readonly<Struck>[] {
    return this.#live;
  }

  clear(): void {
    this.#live = [];
  }

  update(frame: Frame, events: readonly BattleEvent[], seconds: number): void {
    for (const event of events) {
      const struck = struckIn(event, frame, this.#radiusOf);
      if (!struck) continue;
      const same = (hit: Struck) => hit.entity === struck.entity && hit.turn === struck.turn;
      const known = this.#live.find(same);
      // The shells of one burst are one mark.
      if (known) known.age = Math.min(known.age, JUMP_SECONDS);
      else this.#live.push({ ...struck, age: 0 });
    }
    this.#marks.start();
    for (const hit of this.#live) {
      hit.age += seconds;
      const i = frame.ids.subarray(0, frame.count).indexOf(hit.entity);
      if (i >= 0) this.#draw(hit, frame, i);
    }
    this.#live = this.#live.filter(({ age }) => age < SHOWN_SECONDS);
    this.#marks.finish();
  }

  #draw({ side, turn, age }: Struck & { age: number }, frame: Frame, i: number): void {
    const { hex, width } = LOOKS[side];
    const [x, z] = [frame.x[i] ?? 0, frame.z[i] ?? 0];
    const left = 1 - age / SHOWN_SECONDS;
    const jump = Math.max(0, 1 - age / JUMP_SECONDS);
    const radius = this.#radiusOf(kindIn(frame.packed[i] ?? 0)) + ROOM_M - JUMP_M * jump;
    const middle = (frame.heading[i] ?? 0) + turn;
    const step = ((Math.PI / 2) * SHARE) / DASHES;
    for (let n = 0; n < DASHES; n++) {
      const at = middle + (n - (DASHES - 1) / 2) * step;
      const [atX, atZ] = [x + Math.sin(at) * radius, z - Math.cos(at) * radius];
      // It gets thinner until it is gone. See-through marks would need a
      // material for each.
      const wide = width * Math.min(1, 2.5 * left);
      const y = this.#ground.bridged(atX, atZ);
      const lies = y > this.#ground.heightAt(atX, atZ) + 0.3 ? y : undefined;
      this.#marks.add(atX, atZ, at + Math.PI / 2, wide, radius * step * 1.05, hex, lies);
    }
  }
}
