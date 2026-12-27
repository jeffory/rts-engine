import { type BattleEvent, isInside, type Learned, type Snapshot } from "./snapshot.ts";

export const TICKS_PER_SECOND = 20;

/** Further behind than this and playback jumps instead of catching up. */
const MAX_LAG_TICKS = 3;

/** Positions for one rendered frame. The arrays are reused between frames. */
export interface Frame {
  count: number;
  ids: Int32Array;
  unitIds: Int32Array;
  packed: Int32Array;
  state: Int32Array;
  x: Float32Array;
  z: Float32Array;
  /** Radians clockwise from north (-z), seen from above. */
  heading: Float32Array;
  /** The same for its turret or gun. Equal to the heading for those without one. */
  aim: Float32Array;
  /** What units got for their fights. Beginners are not there. */
  learned: ReadonlyMap<number, Learned>;
}

function emptyFrame(capacity: number): Frame {
  return {
    count: 0,
    ids: new Int32Array(capacity),
    unitIds: new Int32Array(capacity),
    packed: new Int32Array(capacity),
    state: new Int32Array(capacity),
    x: new Float32Array(capacity),
    z: new Float32Array(capacity),
    heading: new Float32Array(capacity),
    aim: new Float32Array(capacity),
    learned: new Map(),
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
  /** The clock at the last call of `advance`. */
  #shown = 0;
  /** Not on screen yet. Oldest first. */
  #coming: BattleEvent[] = [];
  #due: BattleEvent[] = [];

  get newest(): Snapshot | undefined {
    return this.#snapshots.at(-1);
  }

  /** True once the frame shows the newest snapshot exactly. */
  get settled(): boolean {
    return this.#clock === (this.newest?.tick ?? 0);
  }

  reset(): void {
    this.#snapshots = [];
    this.#clock = this.#shown = 0;
    this.frame.count = 0;
    [this.#coming, this.#due] = [[], []];
  }

  /** What has happened on screen since the last time this was called. */
  takeEvents(): BattleEvent[] {
    const events = this.#due;
    this.#due = [];
    return events;
  }

  /**
   * Adds a snapshot and returns the buffers that are no longer needed. Another
   * one of the same tick is what orders have changed while the battle is paused.
   */
  push(snapshot: Snapshot): ArrayBuffer[] {
    const retired: ArrayBuffer[] = [];
    if (this.#snapshots.length === 0) this.#clock = this.#shown = snapshot.tick;
    if (this.newest?.tick === snapshot.tick) {
      const last = this.#snapshots.pop();
      if (last) retired.push(last.buffer);
    }
    this.#snapshots.push(snapshot);
    this.#coming.push(...snapshot.events);
    if (snapshot.tick - this.#clock > MAX_LAG_TICKS * Math.max(1, this.speed)) {
      this.#clock = snapshot.tick;
    }
    while ((this.#snapshots[1]?.tick ?? Number.POSITIVE_INFINITY) <= this.#clock) {
      const old = this.#snapshots.shift();
      if (old) retired.push(old.buffer);
    }
    return retired;
  }

  /** Returns how many seconds of the battle went by. */
  advance(seconds: number): number {
    const newest = this.newest;
    if (!newest) return 0;
    this.#clock = Math.min(newest.tick, this.#clock + seconds * TICKS_PER_SECOND * this.speed);
    const next = this.#snapshots.find((s) => s.tick >= this.#clock) ?? newest;
    const previous = this.#snapshots.findLast((s) => s.tick <= this.#clock) ?? next;
    const span = next.tick - previous.tick;
    const later = this.#coming.findIndex((event) => event.tick > next.tick);
    const due = this.#coming.splice(0, later < 0 ? this.#coming.length : later);
    // After a jump only the last moments are shown, and what is still there to
    // see: the dead and the ruins.
    const recent = next.tick - MAX_LAG_TICKS * Math.max(1, this.speed);
    const stays = (type: BattleEvent["type"]) =>
      type === "death" || type === "collapse" || type === "wreck";
    this.#due.push(...due.filter(({ tick, type }) => tick > recent || stays(type)));
    this.#blend(previous, next, span === 0 ? 1 : (this.#clock - previous.tick) / span);
    const elapsed = (this.#clock - this.#shown) / TICKS_PER_SECOND;
    this.#shown = this.#clock;
    return elapsed;
  }

  /** Both snapshots list entities by ascending id, so one pass pairs them up. */
  #blend(previous: Snapshot, next: Snapshot, amount: number): void {
    if (next.count > this.frame.ids.length) this.frame = emptyFrame(next.count * 2);
    const { frame } = this;
    frame.count = next.count;
    frame.learned = next.learned;
    frame.ids.set(next.ids);
    frame.unitIds.set(next.unitIds);
    frame.packed.set(next.packed);
    frame.state.set(next.state);
    let p = 0;
    for (let i = 0; i < next.count; i++) {
      const id = next.ids[i] ?? 0;
      while (p < previous.count && (previous.ids[p] ?? 0) < id) p++;
      const [x, z] = [next.xOf(i), next.zOf(i)];
      // Doors are not wide enough to be seen in: nobody slides through a wall.
      const known =
        p < previous.count &&
        previous.ids[p] === id &&
        isInside(previous.packed[p] ?? 0) === isInside(next.packed[i] ?? 0);
      const [fromX, fromZ] = known ? [previous.xOf(p), previous.zOf(p)] : [x, z];
      frame.x[i] = fromX + (x - fromX) * amount;
      frame.z[i] = fromZ + (z - fromZ) * amount;
      const [facingX, facingZ] = [next.facingXOf(i), next.facingZOf(i)];
      const [aimX, aimZ] = [next.turretXOf(i), next.turretZOf(i)];
      frame.heading[i] = known
        ? between(previous.facingXOf(p), previous.facingZOf(p), facingX, facingZ, amount)
        : Math.atan2(facingX, -facingZ);
      frame.aim[i] = known
        ? between(previous.turretXOf(p), previous.turretZOf(p), aimX, aimZ, amount)
        : Math.atan2(aimX, -aimZ);
    }
  }
}

/** The heading some way between two directions, the short way round. */
function between(x: number, z: number, toX: number, toZ: number, amount: number): number {
  return Math.atan2(x + (toX - x) * amount, -(z + (toZ - z) * amount));
}
