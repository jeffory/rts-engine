/** The smoke that the player knows of, asked for once in every tick. */

import type { SimClient } from "./sim/client.ts";
import { type Cloud, decodeSmoke } from "./sim/smoke.ts";

export class Clouds {
  /** As the simulation said it last. */
  all: readonly Cloud[] = [];
  readonly #sim: SimClient;
  readonly #told: (clouds: readonly Cloud[], tick: number) => void;
  #asking = false;
  /** The tick that they were last asked for. */
  #known = -1;
  /** Goes up with every new battle, so that late answers are not taken for it. */
  #battle = 0;

  constructor(sim: SimClient, told: (clouds: readonly Cloud[], tick: number) => void) {
    [this.#sim, this.#told] = [sim, told];
  }

  /** For a new battle. */
  reset(): void {
    this.#battle++;
    this.#known = -1;
    this.all = [];
  }

  /** Call once per drawn frame. */
  frame(): void {
    const tick = this.#sim.playback.newest?.tick ?? -1;
    if (tick === this.#known || this.#asking) return;
    this.#known = tick;
    void this.#ask(tick);
  }

  async #ask(tick: number): Promise<void> {
    this.#asking = true;
    const battle = this.#battle;
    try {
      const clouds = decodeSmoke(await this.#sim.call("query", "smoke"));
      if (battle !== this.#battle) return;
      this.all = clouds;
      this.#told(clouds, tick);
    } finally {
      this.#asking = false;
    }
  }
}
