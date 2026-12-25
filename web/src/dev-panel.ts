/** Overlays, numbers and a shelling tool. Development builds only. */

import type { Player } from "./player.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";

const SHELLS = {
  light: { radius_cm: 180, depth_cm: 60 },
  mortar: { radius_cm: 300, depth_cm: 100 },
  heavy: { radius_cm: 520, depth_cm: 200 },
} as const;
type Shell = keyof typeof SHELLS;

const REFRESH_MS = 500;

export class DevPanel {
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #numbers = document.createElement("p");
  readonly #shell = document.createElement("select");
  #frames = 0;
  #since = performance.now();

  constructor(view: View, sim: SimClient, surface: HTMLElement, player: Player) {
    this.#view = view;
    this.#sim = sim;
    const panel = document.createElement("form");
    panel.id = "dev";
    panel.append(
      this.#numbers,
      this.#shellPicker(),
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
    player.claimed = () => this.#armed;
    document.body.append(panel);
    surface.addEventListener("pointerdown", (event) => {
      if (event.button === 0) this.#fire(event.clientX, event.clientY);
    });
  }

  /** Call once per drawn frame. */
  frame(now: number): void {
    this.#frames++;
    const elapsed = now - this.#since;
    if (elapsed < REFRESH_MS) return;
    const { triangles, calls } = this.#view.cost;
    this.#numbers.textContent =
      `${Math.round((this.#frames * 1000) / elapsed)} fps, tick ${this.#sim.tickMs.toFixed(2)} ms, ` +
      `${Math.round(triangles / 1000)}k triangles, ${calls} draws`;
    this.#frames = 0;
    this.#since = now;
    this.#shell.disabled = !this.#sim.info?.sandbox;
  }

  /** Whether a click drops a shell instead of selecting. */
  get #armed(): boolean {
    return this.#shell.value !== "" && !this.#shell.disabled;
  }

  #fire(clientX: number, clientY: number): void {
    const shell = SHELLS[this.#shell.value as Shell];
    if (!shell || !this.#sim.info?.sandbox) return;
    const at = this.#view.groundAt(clientX, clientY);
    if (!at) return;
    const at_cm: [number, number] = [Math.round(at.x * 100), Math.round(at.z * 100)];
    this.#sim.call("command", { player: 0, action: { explode: { at_cm, ...shell } } });
  }

  #shellPicker(): HTMLElement {
    const label = document.createElement("label");
    this.#shell.name = "shell";
    for (const [value, text] of [
      ["", "nothing"],
      ["light", "a light shell"],
      ["mortar", "a mortar shell"],
      ["heavy", "a heavy shell"],
    ] as const) {
      this.#shell.add(new Option(text, value));
    }
    label.append("Click the ground to drop ", this.#shell);
    return label;
  }

  #overlay(text: string, show: (on: boolean) => void): HTMLElement {
    const [label, box] = [document.createElement("label"), document.createElement("input")];
    box.type = "checkbox";
    box.addEventListener("change", () => show(box.checked));
    label.append(box, ` ${text}`);
    return label;
  }
}
