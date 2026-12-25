/** What the page answers to the player with. */

import type { Action } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import type { PageSound } from "./catalogue.ts";

export class PageCues {
  readonly #player: number;
  readonly #say: (sound: PageSound) => void;
  #selected = new Set<number>();
  /** Our trenches that are not finished. */
  #trenches = new Set<number>();
  readonly #abandoned = new Set<number>();
  /** Bunkers of ours that are not finished. */
  #sites = new Set<number>();

  constructor(player: number, say: (sound: PageSound) => void) {
    this.#player = player;
    this.#say = say;
  }

  /** For a new battle. */
  clear(): void {
    for (const known of [this.#selected, this.#trenches, this.#abandoned, this.#sites]) {
      known.clear();
    }
  }

  /** Who is selected now. Those who are gone are dead or were let go: no sound. */
  selected(units: readonly number[]): void {
    if (units.some((unit) => !this.#selected.has(unit))) this.#say("ui-select");
    this.#selected = new Set(units);
  }

  ordered(action: Action): void {
    if ("abandon_trench" in action) this.#abandoned.add(action.abandon_trench.trench);
    this.#say("dig" in action || "build" in action ? "ui-placed" : "ui-order");
  }

  /** Our unfinished trenches. One that is gone without being given up is dug. */
  trenches(plans: readonly { id: number }[]): void {
    const now = new Set(plans.map(({ id }) => id));
    for (const id of this.#trenches) {
      if (!now.has(id) && !this.#abandoned.has(id)) this.#say("ui-finished");
    }
    this.#trenches = now;
  }

  /** Everything built or planned. */
  structures(all: readonly Pick<Structure, "id" | "finished" | "owner">[]): void {
    const sites = new Set<number>();
    for (const { id, finished, owner } of all) {
      if (owner !== this.#player) continue;
      if (!finished) sites.add(id);
      else if (this.#sites.has(id)) this.#say("ui-finished");
    }
    this.#sites = sites;
  }
}
