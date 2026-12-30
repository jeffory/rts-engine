/**
 * Mouths of tunnels that are opened from below. The simulation only says how far
 * each of them is. If one grows and nobody works at it, somebody does so from
 * the other side.
 */

import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import { isInside, isWorking, ownerIn, ownKindIn } from "../sim/snapshot.ts";

/** One that is not finished yet. */
export interface Dug {
  id: number;
  owner: number;
  x: number;
  z: number;
  /** How far it is, in percent. */
  health: number;
}

/** Somebody who is at work above the ground. */
export interface Digger {
  owner: number;
  x: number;
  z: number;
}

/** What one of them does to the ground in this frame. */
export interface Heave {
  x: number;
  z: number;
  /** How far it is, from 0 to 1. */
  part: number;
  /** How many bits of earth fly now. */
  clods: number;
  /** How hard the ground shakes from now on, or 0. */
  shakes: number;
  /** What was lying over it falls in. */
  bursts: boolean;
}

/** Whoever digs one from above is at most so far from its middle, in metres. */
const BESIDE_M = 9;
/** So long after it has last grown nobody is at work any more. */
const PAUSE_SECONDS = 1.2;
/** Clods per second in the beginning, and how many more in the end. */
const [CLODS, MORE_CLODS] = [14, 110];
/** The ground shakes again after so long, and sooner in the end. */
const [SHAKES_SECONDS, SOONER] = [1.1, 0.55];
/** When it breaks open. Before that the ground only swells. */
export const BREAKS_OPEN = 0.34;

/** Whoever opens one from below is at work as well, and at the same place. */
export function diggersAmong(
  { count, packed, x, z }: Pick<Frame, "count" | "packed" | "x" | "z">,
  kinds: readonly Pick<UnitKind, "digs_tunnels">[],
): Digger[] {
  const diggers: Digger[] = [];
  for (let i = 0; i < count; i++) {
    const one = packed[i] ?? 0;
    if (!isWorking(one) || isInside(one) || !kinds[ownKindIn(one)]?.digs_tunnels) continue;
    diggers.push({ owner: ownerIn(one), x: x[i] ?? 0, z: z[i] ?? 0 });
  }
  return diggers;
}

interface Known {
  health: number;
  /** Seconds since it has grown. */
  idle: number;
  clods: number;
  shakes: number;
}

export class Openings {
  /** Those that somebody opens from below. */
  readonly below = new Set<number>();
  heaves: readonly Heave[] = [];
  readonly #known = new Map<number, Known>();

  clear(): void {
    this.below.clear();
    this.#known.clear();
    this.heaves = [];
  }

  advance(sites: readonly Dug[], diggers: readonly Digger[], seconds: number): void {
    const there = new Set(sites.map(({ id }) => id));
    for (const id of this.#known.keys()) {
      if (there.has(id)) continue;
      this.#known.delete(id);
      this.below.delete(id);
    }
    this.heaves = sites.flatMap((site) => this.#heave(site, diggers, seconds) ?? []);
  }

  #heave(site: Dug, diggers: readonly Digger[], seconds: number): Heave | undefined {
    const { id, owner, x, z, health } = site;
    const before = this.#known.get(id);
    if (!before) {
      const known = { health, idle: PAUSE_SECONDS, clods: 0, shakes: 0 };
      this.#known.set(id, known);
      return undefined;
    }
    const was = before.health;
    before.health = health;
    before.idle += seconds;
    if (health > was) {
      before.idle = 0;
      const works = (one: Digger) =>
        one.owner === owner && Math.hypot(one.x - x, one.z - z) < BESIDE_M;
      if (diggers.some(works)) this.below.delete(id);
      else this.below.add(id);
    }
    if (!this.below.has(id) || before.idle >= PAUSE_SECONDS) return undefined;
    const part = health / 100;
    before.clods += (CLODS + MORE_CLODS * part) * seconds;
    const clods = Math.floor(before.clods);
    before.clods -= clods;
    before.shakes -= seconds;
    const shakes = before.shakes <= 0 ? 0.35 + 0.65 * Math.min(1, 1.5 * part) : 0;
    if (shakes > 0) before.shakes = SHAKES_SECONDS - SOONER * part;
    const bursts = was / 100 < BREAKS_OPEN && part >= BREAKS_OPEN;
    return { x, z, part, clods, shakes, bursts };
  }
}
