/** Who is marked on the minimap, and how. Knows nothing about drawing. */

import type { Frame } from "../sim/interpolator.ts";
import { healthIn, isInside, ownerIn, suppressionIn } from "../sim/snapshot.ts";

/** How long somebody counts as under fire after being hurt. */
const HURT_MS = 2_000;

/** What a unit is filled with. */
export const Fill = {
  /** Not marked. */
  None: 0,
  Enemy: 1,
  Own: 2,
  /** Under fire, in the bright half of blinking. */
  Struck: 3,
} as const;

/** The point on the map at a point on the page. Outside the box it is the nearest edge. */
export function spotOn(
  box: Pick<DOMRect, "left" | "top" | "width" | "height">,
  clientX: number,
  clientY: number,
  size: number,
): { x: number; z: number } {
  const share = (v: number) => Math.min(1, Math.max(0, v));
  return {
    x: share((clientX - box.left) / box.width) * size,
    z: share((clientY - box.top) / box.height) * size,
  };
}

/**
 * Knows who is being shot at. Soldiers show it by how suppressed they are,
 * vehicles only by losing health.
 */
export class UnderFire {
  /** All three by the id of the entity. */
  #health = new Uint8Array(1024);
  #hurtUntil = new Float64Array(1024);
  #struck = new Uint8Array(1024);

  update(frame: Frame, now: number): void {
    // Ids ascend, so the last one is the largest.
    this.#makeRoom(frame.count > 0 ? (frame.ids[frame.count - 1] ?? 0) : 0);
    for (let i = 0; i < frame.count; i++) {
      const id = frame.ids[i] ?? 0;
      const state = frame.state[i] ?? 0;
      const health = healthIn(state);
      if (health < (this.#health[id] ?? 0)) this.#hurtUntil[id] = now + HURT_MS;
      this.#health[id] = health;
      const hurt = (this.#hurtUntil[id] ?? 0) > now;
      this.#struck[id] = hurt || suppressionIn(state) > 0 ? 1 : 0;
    }
  }

  /** As of the last update. */
  has(id: number): boolean {
    return this.#struck[id] === 1;
  }

  #makeRoom(id: number): void {
    if (id < this.#health.length) return;
    const [health, hurtUntil] = [this.#health, this.#hurtUntil];
    this.#health = new Uint8Array(2 * id);
    this.#hurtUntil = new Float64Array(2 * id);
    this.#struck = new Uint8Array(2 * id);
    this.#health.set(health);
    this.#hurtUntil.set(hurtUntil);
  }
}

/** Writes a `Fill` for each entity. `bright` is the half of blinking in which it shows. */
export function sortUnits(
  frame: Frame,
  player: number,
  fire: UnderFire,
  bright: boolean,
  fills: Uint8Array,
): void {
  for (let i = 0; i < frame.count; i++) {
    const packed = frame.packed[i] ?? 0;
    if (isInside(packed)) fills[i] = Fill.None;
    else if (ownerIn(packed) !== player) fills[i] = Fill.Enemy;
    else fills[i] = bright && fire.has(frame.ids[i] ?? 0) ? Fill.Struck : Fill.Own;
  }
}
