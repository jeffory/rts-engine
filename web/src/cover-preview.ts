/** Shows what cover the selected soldiers would find at the cursor. */

import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import { decodeWorth, type Worth } from "./sim/tactics.ts";

/** Asked again this often while the cursor moves... */
const MOVING_MS = 60;
/** ...and this often while it rests, because the battle goes on. */
const RESTING_MS = 400;

export class CoverPreview {
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: number;
  #asked = { x: 0, z: 0, units: "", at: 0 };
  #asking = false;
  places: readonly Worth[] = [];

  constructor(view: View, sim: SimClient, player: number) {
    this.#view = view;
    this.#sim = sim;
    this.#player = player;
  }

  /** Call once per drawn frame, with nothing to show if `at` is missing. */
  frame(now: number, units: number[], at: { x: number; z: number } | undefined): void {
    if (!at || units.length === 0) {
      if (this.places.length > 0) this.#show([]);
      this.#asked.units = "";
      return;
    }
    const key = units.join();
    const { x, z, units: before, at: when } = this.#asked;
    const still = key === before && Math.hypot(at.x - x, at.z - z) < 0.05;
    if (this.#asking || now - when < (still ? RESTING_MS : MOVING_MS)) return;
    this.#asked = { ...at, units: key, at: now };
    void this.#ask(units, at, key);
  }

  async #ask(units: number[], at: { x: number; z: number }, key: string): Promise<void> {
    this.#asking = true;
    try {
      const to_cm: [number, number] = [Math.round(at.x * 100), Math.round(at.z * 100)];
      const places = { player: this.#player, units, to_cm };
      const answer = decodeWorth(await this.#sim.call("query", { places }));
      // The cursor may have left, or something else been selected, meanwhile.
      if (this.#asked.units === key) this.#show(answer);
    } finally {
      this.#asking = false;
    }
  }

  #show(places: readonly Worth[]): void {
    this.places = places;
    this.#view.commands.showCover(places);
  }
}
