/**
 * How far each cloud of smoke reaches on the screen. The simulation says it once
 * for each tick, in steps of half a metre, so it is smoothed here. What still
 * hangs in the air afterwards hides nothing.
 */

import type { Cloud } from "../../sim/smoke.ts";

/** About as long as the simulation takes for it. */
const SPREADS_SECONDS = 2.5;
const SHRINKS_SECONDS = 5;
/** Smoke that nobody sees any more is off the screen after this. */
const LOST_SECONDS = 0.5;
/** What is left of a cloud comes, stays a while, and is gone after the last of these. */
const [WISPS_COME, WISPS_THIN, WISPS_END] = [2, 3.5, 9];
/** More than this between two ticks that are told is a jump. */
const JUMP_TICKS = 40;

/** A cloud as it is drawn. */
export interface Drawn {
  x: number;
  z: number;
  /** The radius that it spreads to, and the one it has on the screen. */
  wide: number;
  radius: number;
  /** From 0 to 1: how much of it hangs in the air without hiding anything. */
  wisps: number;
}

interface Known extends Drawn {
  goal: number;
  /** Seconds since it has begun to go, or nothing before that. */
  goes: number | undefined;
  /** The player is not told of it any more. */
  lost: boolean;
}

export class Clouds {
  readonly #known = new Map<string, Known>();
  /** Those of them that hide something, which is asked for everybody in every frame. */
  #thick: readonly Known[] = [];
  #tick = 0;

  /** All that there is to be seen. */
  get drawn(): Iterable<Drawn> {
    return this.#known.values();
  }

  get size(): number {
    return this.#known.size;
  }

  clear(): void {
    this.#known.clear();
    this.#thick = [];
    this.#tick = 0;
  }

  /** Takes what the simulation says about some tick. */
  told(clouds: readonly Cloud[], tick: number): void {
    const jump = Math.abs(tick - this.#tick) > JUMP_TICKS;
    this.#tick = tick;
    if (jump) this.#known.clear();
    const now = new Map<string, Cloud>();
    for (const cloud of clouds) {
      // Two may stand in the same place.
      const key = `${cloud.x} ${cloud.z}`;
      if (cloud.radius > (now.get(key)?.radius ?? 0)) now.set(key, cloud);
    }
    for (const [key, known] of this.#known) known.lost = !now.has(key);
    for (const [key, { x, z, wide, radius }] of now) {
      const known = this.#known.get(key) ?? start(x, z, wide, jump ? radius : 0);
      this.#known.set(key, known);
      if (radius > known.goal) known.goes = undefined;
      // It never does before it has spread.
      else if (radius < known.goal) known.goes ??= 0;
      known.goal = radius;
    }
    this.#sort();
  }

  /** `seconds` of the battle go by. */
  advance(seconds: number): void {
    if (seconds <= 0) return;
    for (const [key, cloud] of this.#known) {
      // Its last half metre is gone before the simulation takes it away.
      const ends = cloud.goes !== undefined && cloud.goal < 1;
      const goal = cloud.lost ? 0 : cloud.goal;
      const takes = cloud.lost && !ends ? LOST_SECONDS : SHRINKS_SECONDS;
      if (goal > cloud.radius) {
        cloud.radius = Math.min(goal, cloud.radius + (seconds * cloud.wide) / SPREADS_SECONDS);
      } else {
        cloud.radius = Math.max(goal, cloud.radius - (seconds * cloud.wide) / takes);
      }
      if (cloud.goes !== undefined) cloud.goes += seconds;
      cloud.wisps = cloud.lost && !ends ? cloud.radius / cloud.wide : wispsAfter(cloud.goes);
      if (cloud.lost && cloud.radius <= 0 && cloud.wisps <= 0) this.#known.delete(key);
    }
    this.#sort();
  }

  #sort(): void {
    this.#thick = [...this.#known.values()].filter(({ radius }) => radius > 0);
  }

  /** Whether a place is inside the smoke, or no more than `metres` outside of it. */
  near(x: number, z: number, metres: number): boolean {
    for (const cloud of this.#thick) {
      const [dx, dz, reach] = [x - cloud.x, z - cloud.z, cloud.radius + metres];
      if (dx * dx + dz * dz <= reach * reach) return true;
    }
    return false;
  }
}

function start(x: number, z: number, wide: number, radius: number): Known {
  return { x, z, wide, radius, wisps: 0, goal: radius, goes: undefined, lost: false };
}

function wispsAfter(seconds: number | undefined): number {
  if (seconds === undefined || seconds >= WISPS_END) return 0;
  const left = (WISPS_END - seconds) / (WISPS_END - WISPS_THIN);
  return Math.min(1, seconds / WISPS_COME) * Math.min(1, left);
}
