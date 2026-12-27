/**
 * Turns clouds of smoke into sounds: each pops open and hisses until it has
 * spread, and then ever weaker. It goes only by the clouds that the player is
 * told of, so nothing here can give away smoke that nobody sees.
 */

import type { Cloud } from "../sim/smoke.ts";
import type { SoundName } from "./catalogue.ts";

type Say = (sound: SoundName, x: number, z: number) => void;
/** `level` is from 0 to 1. */
type Hiss = (x: number, z: number, level: number) => void;

/** First it lands with a thud, and this much later it opens. */
const FUSE_SECONDS = 0.2;
/** About as long as the simulation takes to spread it. It hisses at its loudest until then. */
const SPREADS_SECONDS = 2.5;
/** And is silent after this. */
const HISSES_SECONDS = 8;
/** Smoke of others that has spread further than this has not opened just now. */
const JUST_OPENED = 0.4;

interface Known {
  x: number;
  z: number;
  /** Seconds since it landed, or nothing as long as that cannot be told. */
  ago: number | undefined;
  pops: boolean;
  /** As it was told first. Whether it grows from there shows if it has just come. */
  radius: number;
  told: boolean;
}

export class SmokeCues {
  readonly #say: Say;
  readonly #hiss: Hiss;
  /** By its place. Clouds do not move. */
  readonly #known = new Map<string, Known>();
  #last: readonly Cloud[] | undefined;

  constructor(say: Say, hiss: Hiss) {
    [this.#say, this.#hiss] = [say, hiss];
  }

  /** For a new battle. */
  clear(): void {
    this.#known.clear();
    this.#last = undefined;
  }

  /**
   * Call once per drawn frame, with all smoke that the player knows of.
   * `elapsed` is time of the battle, so nothing hisses while it is paused.
   */
  frame(clouds: readonly Cloud[], elapsed: number): void {
    if (clouds !== this.#last) this.#take(clouds);
    if (elapsed <= 0) return;
    for (const cloud of this.#known.values()) {
      if (cloud.ago === undefined) continue;
      cloud.ago += elapsed;
      if (cloud.ago < FUSE_SECONDS) continue;
      if (cloud.pops) this.#say("smoke-pop", cloud.x, cloud.z);
      cloud.pops = false;
      const level = levelAfter(cloud.ago);
      if (level > 0) this.#hiss(cloud.x, cloud.z, level);
    }
  }

  #take(clouds: readonly Cloud[]): void {
    this.#last = clouds;
    for (const known of this.#known.values()) known.told = false;
    for (const { x, z, wide, radius, lands } of clouds) {
      if (lands > 0) continue;
      const key = `${x} ${z}`;
      const known = this.#known.get(key);
      if (!known) {
        // Its own side is told of it as it lands, before it has spread at all.
        const ago = radius === 0 ? 0 : undefined;
        this.#known.set(key, { x, z, ago, pops: true, radius, told: true });
        continue;
      }
      known.told = true;
      if (known.ago !== undefined || radius <= known.radius) continue;
      known.ago = (SPREADS_SECONDS * radius) / wide;
      known.pops = known.radius < JUST_OPENED * wide;
    }
    for (const [key, { told }] of this.#known) if (!told) this.#known.delete(key);
  }
}

function levelAfter(seconds: number): number {
  const left = (HISSES_SECONDS - seconds) / (HISSES_SECONDS - SPREADS_SECONDS);
  return Math.min(1, Math.max(0, left)) ** 2;
}
