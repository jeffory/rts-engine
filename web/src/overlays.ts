/** Developer overlays: asks the simulation what it thinks, and shows it. */

import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import { decodeLinesOfFire, decodeWorth } from "./sim/tactics.ts";

const OVERLAYS = ["cover", "claims", "lines_of_fire", "suppression"] as const;
export type Overlay = (typeof OVERLAYS)[number];

const REFRESH_MS = 200;
/** Cover is shown this far around the middle of the view, in metres. */
const REACH_M = 30;

export class Overlays {
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #selected: () => number | undefined;
  readonly #on = new Set<Overlay>();
  #next = 0;
  #asking = false;

  /** `selected` names the unit through whose eyes cover is judged. */
  constructor(view: View, sim: SimClient, selected: () => number | undefined) {
    this.#view = view;
    this.#sim = sim;
    this.#selected = selected;
  }

  set(overlay: Overlay, on: boolean): void {
    if (on) this.#on.add(overlay);
    else this.#on.delete(overlay);
    this.#next = 0;
    const { overlays } = this.#view;
    if (this.#on.has("cover") === false) overlays.showCover([]);
    if (this.#on.has("claims") === false) overlays.showClaims([]);
    if (this.#on.has("lines_of_fire") === false) overlays.showLines([]);
    if (this.#on.has("suppression") === false) overlays.showFear(undefined);
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    if (this.#on.has("suppression")) this.#view.overlays.showFear(this.#sim.playback.frame);
    if (this.#on.size === 0 || this.#asking || now < this.#next) return;
    this.#next = now + REFRESH_MS;
    this.#asking = true;
    this.#refresh().finally(() => {
      this.#asking = false;
    });
  }

  async #refresh(): Promise<void> {
    const { overlays, rig } = this.#view;
    if (this.#on.has("cover")) {
      const at_cm: [number, number] = [Math.round(rig.pose.x * 100), Math.round(rig.pose.z * 100)];
      const cover = { unit: this.#selected() ?? null, at_cm, reach: REACH_M };
      const cells = decodeWorth(await this.#sim.call("query", { cover }));
      if (this.#on.has("cover")) overlays.showCover(cells);
    }
    if (this.#on.has("claims")) {
      const places = decodeWorth(await this.#sim.call("query", "claims"));
      if (this.#on.has("claims")) overlays.showClaims(places);
    }
    if (this.#on.has("lines_of_fire")) {
      const lines = decodeLinesOfFire(await this.#sim.call("query", "lines_of_fire"));
      if (this.#on.has("lines_of_fire")) overlays.showLines(lines);
    }
  }
}
