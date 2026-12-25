/** How something that happens on the map is heard by whoever looks at it. */

import type { CameraPose } from "../render/camera.ts";

/** Up to here everything is as loud as it gets. */
const BESIDE_M = 24;
/** More than in the open air, so that what is close stands out from the rest. */
const FALLS = 1.4;
/** From here on it fades, until it is gone. */
const [FADES_M, GONE_M] = [130, 200];
/** How much of the way up to the camera counts. */
const HEIGHT = 0.8;
/** Never all the way: a sound in one ear only is unpleasant. */
const WIDEST = 0.75;
/** Below this the lens says nothing sensible about sides. */
const NEAREST_M = 4;

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** `listen` answers in its own fields, so that hearing 400 units allocates nothing. */
export class Ear {
  /** From 0 to 1. */
  gain = 0;
  /** From -1 at the left to 1 at the right. */
  pan = 0;
  /** Metres, with how high up we are. */
  away = 0;
  /** Everything above this many hertz is lost on the way. */
  cutoff = 20_000;

  #x = 0;
  #z = 0;
  #distance = 1;
  #sin = 0;
  #cos = 1;
  #flat = 1;
  #spread = 1;

  /** `spread` is how far the picture reaches to one side, per metre of depth. */
  aim({ x, z, distance, heading, pitch }: CameraPose, spread: number): void {
    [this.#x, this.#z, this.#distance, this.#spread] = [x, z, distance, spread];
    const turn = (heading * Math.PI) / 180;
    [this.#sin, this.#cos] = [Math.sin(turn), Math.cos(turn)];
    this.#flat = Math.cos((pitch * Math.PI) / 180);
  }

  /** Returns false if it is too far away to be heard. */
  listen(x: number, z: number): boolean {
    const [dx, dz] = [x - this.#x, z - this.#z];
    this.away = Math.hypot(dx, dz, this.#distance * HEIGHT);
    const fades = clamp((GONE_M - this.away) / (GONE_M - FADES_M), 0, 1);
    this.gain = Math.min(1, BESIDE_M / this.away) ** FALLS * fades;
    const right = dx * this.#cos - dz * this.#sin;
    const ahead = -dx * this.#sin - dz * this.#cos;
    const depth = Math.max(NEAREST_M, this.#distance + ahead * this.#flat);
    this.pan = WIDEST * clamp(right / (depth * this.#spread), -1, 1);
    this.cutoff = clamp(20_000 * (BESIDE_M / this.away), 2_400, 20_000);
    return this.gain > 0;
  }
}
