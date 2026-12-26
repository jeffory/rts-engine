/** Overlays and numbers. Development builds only. */

import type { Player } from "./player.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";

const REFRESH_MS = 500;

export class DevPanel {
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #numbers = document.createElement("p");
  #frames = 0;
  #since = performance.now();

  constructor(view: View, sim: SimClient, player: Player) {
    this.#view = view;
    this.#sim = sim;
    const panel = document.createElement("form");
    panel.id = "dev";
    panel.append(
      this.#numbers,
      this.#overlay("Show all routes and places", (on) => {
        player.showAllRoutes = on;
      }),
      this.#overlay("Show rebuilt terrain chunks", (on) => {
        view.terrain.rebuilt.visible = on;
      }),
      this.#overlay("Show cover values", (on) => player.overlays.set("cover", on)),
      this.#overlay("Show claimed positions", (on) => player.overlays.set("claims", on)),
      this.#overlay("Show lines of fire", (on) => player.overlays.set("lines_of_fire", on)),
      this.#overlay("Show suppression", (on) => player.overlays.set("suppression", on)),
    );
    document.body.append(panel);
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    this.#frames++;
    const elapsed = now - this.#since;
    if (elapsed < REFRESH_MS) return;
    const { triangles, calls } = this.#view.cost;
    this.#numbers.textContent =
      `${Math.round((this.#frames * 1000) / elapsed)} fps, tick ${this.#sim.tickMs.toFixed(2)} ms, ` +
      `sight ${this.#sim.lookMs.toFixed(2)} ms, ` +
      `${Math.round(triangles / 1000)}k triangles, ${calls} draws`;
    this.#frames = 0;
    this.#since = now;
  }

  #overlay(text: string, show: (on: boolean) => void): HTMLElement {
    const [label, box] = [document.createElement("label"), document.createElement("input")];
    box.type = "checkbox";
    box.addEventListener("change", () => show(box.checked));
    label.append(box, ` ${text}`);
    return label;
  }
}
