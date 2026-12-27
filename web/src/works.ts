/** What our engineers have finished: each piece of it, and when they are through with all. */

import type { Action } from "./sim/module.ts";
import { isWork, type Order } from "./sim/snapshot.ts";
import type { Structure } from "./sim/structures.ts";

export interface Place {
  x: number;
  z: number;
}

/** A unit, as far as its work is concerned. */
export interface Worker extends Place {
  unit: number;
  order: Order;
  idle: boolean;
}

/** A unit, as far as it can be repaired. */
interface Vehicle extends Place {
  unit: number;
  owner: number;
  kind: number;
  health: readonly number[];
}

/** Whoever works no further away than this had a part in it. */
const TOGETHER_M = 60;

interface Job extends Place {
  /** Something was finished since they were sent to work. */
  done: boolean;
  /** The tick at which they had nothing to do any more. */
  idleAt: number | undefined;
}

export class Works {
  readonly #player: number;
  /** Our trenches that are unfinished or damaged. */
  #trenches = new Map<number, Place>();
  readonly #abandoned = new Set<number>();
  /** Bunkers of ours that are unfinished or damaged. */
  #sites = new Set<number>();
  /** Vehicles of ours that are damaged. */
  readonly #damaged = new Set<number>();
  /** Those who were seen at work, by unit. */
  readonly #jobs = new Map<number, Job>();

  constructor(player: number) {
    this.#player = player;
  }

  /** For a new battle. */
  clear(): void {
    const known = [this.#trenches, this.#abandoned, this.#sites, this.#damaged, this.#jobs];
    for (const all of known) all.clear();
  }

  /** Whoever gets another order was called away, and has nothing to report. */
  ordered(action: Action): void {
    if ("abandon_trench" in action) this.#abandoned.add(action.abandon_trench.trench);
    for (const order of Object.values(action)) {
      if (!("units" in order) || ("queue" in order && order.queue)) continue;
      for (const unit of order.units) this.#jobs.delete(unit);
    }
  }

  /**
   * Takes our trenches that are unfinished or damaged, and returns where one was
   * finished. That is one which is gone without being given up.
   */
  trenches(plans: readonly { id: number; sections: readonly Place[] }[]): Place[] {
    const now = new Map<number, Place>();
    for (const { id, sections } of plans) {
      const middle = sections[sections.length >> 1];
      if (middle) now.set(id, { x: middle.x, z: middle.z });
    }
    const finished = [...this.#trenches].filter(([id]) => !now.has(id) && !this.#abandoned.has(id));
    this.#trenches = now;
    return this.#finish(finished.map(([, place]) => place));
  }

  /** The same for everything built or planned. A repair counts too. */
  structures(
    all: readonly Pick<Structure, "id" | "finished" | "owner" | "health" | "x" | "z">[],
  ): Place[] {
    const sites = new Set<number>();
    const finished: Place[] = [];
    for (const { id, finished: stands, owner, health, x, z } of all) {
      if (owner !== this.#player) continue;
      if (!stands || health < 100) sites.add(id);
      if (stands && health === 100 && this.#sites.has(id)) finished.push({ x, z });
    }
    this.#sites = sites;
    return this.#finish(finished);
  }

  /** The same for vehicles, which nobody but engineers can make whole again. */
  vehicles(all: Iterable<Vehicle>, steers: (kind: number) => boolean): Place[] {
    const whole: Place[] = [];
    for (const { unit, owner, kind, health, x, z } of all) {
      if (owner !== this.#player || !steers(kind)) continue;
      if ((health[0] ?? 0) < 100) this.#damaged.add(unit);
      else if (this.#damaged.delete(unit)) whole.push({ x, z });
    }
    return this.#finish(whole);
  }

  /** Units that have finished something and have found nothing more to do. */
  through(workers: Iterable<Worker>, tick: number): number[] {
    const through: number[] = [];
    for (const { unit, x, z, order, idle } of workers) {
      const job = this.#jobs.get(unit);
      if (isWork(order)) {
        this.#jobs.set(unit, { x, z, done: job?.done ?? false, idleAt: undefined });
      } else if (idle && job) {
        if (job.done) through.push(unit);
        // The page may hear a little later that the last piece is finished.
        const waits = !job.done && tick <= (job.idleAt ?? tick);
        job.idleAt ??= tick;
        if (!waits) this.#jobs.delete(unit);
      }
    }
    return through;
  }

  #finish(places: Place[]): Place[] {
    for (const { x, z } of places) {
      for (const job of this.#jobs.values()) {
        if (Math.hypot(job.x - x, job.z - z) < TOGETHER_M) job.done = true;
      }
    }
    return places;
  }
}
