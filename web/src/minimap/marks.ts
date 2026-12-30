/** Who is marked on the minimap, and how. Knows nothing about drawing. */

import type { Frame } from "../sim/interpolator.ts";
import { healthIn, isInside, kindIn, ownerIn, suppressionIn } from "../sim/snapshot.ts";

/** How long somebody counts as under fire after being hurt. */
const HURT_MS = 2_000;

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

  update(frame: Pick<Frame, "count" | "ids" | "state">, now: number): void {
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

  /** For a new battle, in which the ids and the time begin again. */
  clear(): void {
    for (const known of [this.#health, this.#hurtUntil, this.#struck]) known.fill(0);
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

/** One mark for each unit, in the middle of its members. */
export class UnitMarks {
  count = 0;
  /** All of these by the number of the mark. */
  unit = new Int32Array(256);
  kind = new Int32Array(256);
  owner = new Uint8Array(256);
  x = new Float32Array(256);
  z = new Float32Array(256);
  /** 1 if anybody in it is under fire. */
  struck = new Uint8Array(256);
  #members = new Int32Array(256);
  /** The mark of a unit, counted from 1. */
  #markOf = new Int32Array(1024);

  /** Leaves out whoever is in a structure, since that has a mark of its own. */
  gather(frame: Frame, fire: UnderFire): void {
    for (let i = 0; i < this.count; i++) this.#markOf[this.unit[i] ?? 0] = 0;
    this.count = 0;
    this.#makeRoom(frame);
    for (let i = 0; i < frame.count; i++) {
      const packed = frame.packed[i] ?? 0;
      if (isInside(packed)) continue;
      const unit = frame.unitIds[i] ?? 0;
      let mark = (this.#markOf[unit] ?? 0) - 1;
      if (mark < 0) {
        mark = this.count++;
        this.#markOf[unit] = mark + 1;
        this.unit[mark] = unit;
        this.kind[mark] = kindIn(packed);
        this.owner[mark] = ownerIn(packed);
        this.x[mark] = this.z[mark] = this.struck[mark] = this.#members[mark] = 0;
      }
      this.x[mark] = (this.x[mark] ?? 0) + (frame.x[i] ?? 0);
      this.z[mark] = (this.z[mark] ?? 0) + (frame.z[i] ?? 0);
      this.#members[mark] = (this.#members[mark] ?? 0) + 1;
      if (fire.has(frame.ids[i] ?? 0)) this.struck[mark] = 1;
    }
    for (let mark = 0; mark < this.count; mark++) {
      const members = this.#members[mark] ?? 1;
      this.x[mark] = (this.x[mark] ?? 0) / members;
      this.z[mark] = (this.z[mark] ?? 0) / members;
    }
  }

  #makeRoom({ count, unitIds }: Frame): void {
    let highest = 0;
    for (let i = 0; i < count; i++) highest = Math.max(highest, unitIds[i] ?? 0);
    if (highest >= this.#markOf.length) this.#markOf = new Int32Array(2 * highest);
    if (count <= this.unit.length) return;
    this.unit = new Int32Array(2 * count);
    this.kind = new Int32Array(2 * count);
    this.owner = new Uint8Array(2 * count);
    this.x = new Float32Array(2 * count);
    this.z = new Float32Array(2 * count);
    this.struck = new Uint8Array(2 * count);
    this.#members = new Int32Array(2 * count);
  }
}
