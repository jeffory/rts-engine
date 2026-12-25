import type { Snapshot } from "./snapshot.ts";

export const TICKS_PER_SECOND = 20;

/** Further behind than this and playback jumps instead of catching up. */
const MAX_LAG_TICKS = 3;

/** Positions for one rendered frame. The arrays are reused between frames. */
export interface Frame {
  count: number;
  ids: Int32Array;
  unitIds: Int32Array;
  packed: Int32Array;
  x: Float32Array;
  z: Float32Array;
  /** Radians clockwise from north (-z), seen from above. */
  heading: Float32Array;
}

function emptyFrame(capacity: number): Frame {
  return {
    count: 0,
    ids: new Int32Array(capacity),
    unitIds: new Int32Array(capacity),
    packed: new Int32Array(capacity),
    x: new Float32Array(capacity),
    z: new Float32Array(capacity),
    heading: new Float32Array(capacity),
  };
}

/**
 * Plays snapshots back at display rate, about one tick behind the newest, so
 * there are normally two to blend between.
 */
export class Interpolator {
  /** Simulation speed. Playback has to run at the same rate. */
  speed = 1;
  frame: Frame = emptyFrame(512);

  /** Oldest first. */
  #snapshots: Snapshot[] = [];
  #clock = 0;

  get newest(): Snapshot | undefined {
    return this.#snapshots.at(-1);
  }

  /** True once the frame shows the newest snapshot exactly. */
  get settled(): boolean {
    return this.#clock === (this.newest?.tick ?? 0);
  }

  reset(): void {
    this.#snapshots = [];
    this.#clock = 0;
    this.frame.count = 0;
  }

  /** Adds a snapshot and returns the buffers that are no longer needed. */
  push(snapshot: Snapshot): ArrayBuffer[] {
    if (this.#snapshots.length === 0) this.#clock = snapshot.tick;
    this.#snapshots.push(snapshot);
    if (snapshot.tick - this.#clock > MAX_LAG_TICKS * Math.max(1, this.speed)) {
      this.#clock = snapshot.tick;
    }
    const retired: ArrayBuffer[] = [];
    while ((this.#snapshots[1]?.tick ?? Number.POSITIVE_INFINITY) <= this.#clock) {
      const old = this.#snapshots.shift();
      if (old) retired.push(old.buffer);
    }
    return retired;
  }

  advance(seconds: number): void {
    const newest = this.newest;
    if (!newest) return;
    this.#clock = Math.min(
      newest.tick,
      this.#clock + seconds * TICKS_PER_SECOND * Math.max(1, this.speed),
    );
    const next = this.#snapshots.find((s) => s.tick >= this.#clock) ?? newest;
    const previous = this.#snapshots.findLast((s) => s.tick <= this.#clock) ?? next;
    const span = next.tick - previous.tick;
    this.#blend(previous, next, span === 0 ? 1 : (this.#clock - previous.tick) / span);
  }

  /** Both snapshots list entities by ascending id, so one pass pairs them up. */
  #blend(previous: Snapshot, next: Snapshot, amount: number): void {
    if (next.count > this.frame.ids.length) this.frame = emptyFrame(next.count * 2);
    const { frame } = this;
    frame.count = next.count;
    frame.ids.set(next.ids);
    frame.unitIds.set(next.unitIds);
    frame.packed.set(next.packed);
    let p = 0;
    for (let i = 0; i < next.count; i++) {
      const id = next.ids[i] ?? 0;
      while (p < previous.count && (previous.ids[p] ?? 0) < id) p++;
      const [x, z] = [next.xOf(i), next.zOf(i)];
      const known = p < previous.count && previous.ids[p] === id;
      const [fromX, fromZ] = known ? [previous.xOf(p), previous.zOf(p)] : [x, z];
      frame.x[i] = fromX + (x - fromX) * amount;
      frame.z[i] = fromZ + (z - fromZ) * amount;
      const [toX, toZ] = [next.facingXOf(i), next.facingZOf(i)];
      const [wasX, wasZ] = known ? [previous.facingXOf(p), previous.facingZOf(p)] : [toX, toZ];
      const facingX = wasX + (toX - wasX) * amount;
      frame.heading[i] = Math.atan2(facingX, -(wasZ + (toZ - wasZ) * amount));
    }
  }
}
