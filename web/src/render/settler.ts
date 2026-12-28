/**
 * Whoever turns into a building. For the simulation they are gone as soon as
 * they are at the edge of the site. Here they go to the middle of it, sit down,
 * and sink into what grows there.
 */

import type { TerrainField } from "../terrain/field.ts";
import type { Actor, Standing } from "./figures.ts";
import { situation } from "./situation.ts";

/** Where a building grows. */
export interface Site {
  id: number;
  owner: number;
  x: number;
  z: number;
  /** In whole percent, which is also how much of it is there. At first it is still 0. */
  health: number;
}

/** With more than this it was there before. Out of sight others go past it. */
const BEGUN = 12;

/** From further away than this nobody has begun it, in metres. */
const BESIDE_M = 9.5;
/** Metres per second, how fast that ends, and how close to the middle is close enough. */
const [PACE, SLOWS, THERE_M] = [3.2, 2.5, 0.12];
/** How fast it turns: at most, and for each radian left. */
const [TURN_RATE, TURN_SHARE] = [2.4, 4];
/** It sits there for so long, and then sinks. Most of it is gone when the first pods come up. */
const [STAYS_SECONDS, SINKS_SECONDS, SINKS_M] = [3, 5.5, 3];
/** The same if there is no building any more. */
const LEAVES_SECONDS = 2;

const TURN = 2 * Math.PI;

/** The building that somebody has just turned into, if it is one that nobody has yet. */
export const siteFor = (
  sites: readonly Site[],
  owner: number,
  x: number,
  z: number,
  taken: ReadonlySet<number>,
): Site | undefined =>
  sites.find(
    (site) =>
      site.owner === owner &&
      site.health < BEGUN &&
      !taken.has(site.id) &&
      Math.hypot(site.x - x, site.z - z) < BESIDE_M,
  );

export class Settler<P> {
  readonly site: Site;
  readonly #actor: Actor<P>;
  #standing: Standing;
  /** Set once it is there. */
  #sits: ((age: number) => P) | undefined;
  /** Seconds since then. */
  #age = 0;
  #sinks = SINKS_SECONDS;
  #sunk = 0;

  constructor(actor: Actor<P>, from: Standing, site: Site) {
    this.#actor = actor;
    this.#standing = { ...from, above: 0, rest: undefined };
    this.site = site;
  }

  get standing(): Standing {
    return { ...this.#standing, above: 0 - SINKS_M * this.#sunk };
  }

  get over(): boolean {
    return this.#sunk >= 1;
  }

  pose(): P {
    return this.#sits?.(this.#age) ?? this.#actor.pose();
  }

  /** There is no building any more. */
  leave(): void {
    this.#age = Math.max(this.#age, STAYS_SECONDS);
    this.#sinks = LEAVES_SECONDS;
  }

  advance(ground: TerrainField, seconds: number): void {
    if (seconds <= 0) return;
    if (!this.#sits) this.#go(ground, seconds);
    else this.#age += seconds;
    if (this.#age > STAYS_SECONDS) this.#sunk = Math.min(1, this.#sunk + seconds / this.#sinks);
  }

  #go(ground: TerrainField, seconds: number): void {
    const { x, z, heading } = this.#standing;
    const [dx, dz] = [this.site.x - x, this.site.z - z];
    const left = Math.hypot(dx, dz);
    const off = Math.atan2(dx, -dz) - heading;
    const turn = off - TURN * Math.round(off / TURN);
    const most = Math.min(TURN_RATE, TURN_SHARE * Math.abs(turn)) * seconds;
    const turned = left < 0.5 ? 0 : Math.max(-most, Math.min(most, turn));
    // It does not go sideways, but waits until it faces there.
    const pace = Math.min(PACE, Math.sqrt(2 * SLOWS * left)) * Math.max(0, Math.cos(turn)) ** 2;
    const by = left === 0 ? 0 : Math.min(1, (Math.max(0.15, pace) * seconds) / left);
    const went = { x: dx * by, z: dz * by };
    this.#standing = { ...this.#standing, x: x + went.x, z: z + went.z, heading: heading + turned };
    const now = this.#standing;
    const around = situation(ground, now.x, now.z, now.heading, now.heading);
    this.#actor.advance(left * by, { ...around, went }, seconds);
    if (left * (1 - by) < THERE_M)
      this.#sits = this.#actor.sit?.(around) ?? this.#actor.die(around);
  }
}
