/** Overlays, numbers, and things to drop on the map. Development builds only. */

import { PLAYER, type Player } from "./player.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import type { Action, BattleInfo } from "./sim/module.ts";
import { label } from "./words.ts";

const SHELLS = {
  light: { radius_cm: 180, depth_cm: 60 },
  mortar: { radius_cm: 300, depth_cm: 100 },
  heavy: { radius_cm: 520, depth_cm: 200 },
} as const;

/** Every scenario has the enemy as this player. */
const ENEMY = 1;

const REFRESH_MS = 500;

type At = [x: number, z: number];

export class DevPanel {
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #numbers = document.createElement("p");
  readonly #drop = document.createElement("select");
  readonly #fog: HTMLInputElement;
  /** What the fog was set to, in which battle. Until it is so, the box says it anyway. */
  #asked: { on: boolean; in: BattleInfo | undefined } | undefined;
  /** What a click does for each choice in the list. */
  readonly #drops = new Map<string, { player: number; action: (at: At) => Action }>();
  #hasUnits = false;
  #frames = 0;
  #since = performance.now();

  constructor(view: View, sim: SimClient, surface: HTMLElement, player: Player) {
    this.#view = view;
    this.#sim = sim;
    const panel = document.createElement("form");
    panel.id = "dev";
    const fog = this.#overlay("Fog of war", (on) => {
      this.#asked = { on, in: sim.info };
      sim.call("command", { player: PLAYER, action: { fog: { on } } });
    });
    this.#fog = fog.querySelector("input") as HTMLInputElement;
    panel.append(
      this.#numbers,
      this.#dropPicker(),
      fog,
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
      if (event.button === 0) this.#release(event.clientX, event.clientY);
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
      `sight ${this.#sim.lookMs.toFixed(2)} ms, ` +
      `${Math.round(triangles / 1000)}k triangles, ${calls} draws`;
    this.#frames = 0;
    this.#since = now;
    this.#drop.disabled = this.#fog.disabled = !this.#sim.info?.sandbox;
    const { foggy } = this.#view.terrain.seen;
    if (this.#asked?.on === foggy || this.#asked?.in !== this.#sim.info) this.#asked = undefined;
    this.#fog.checked = this.#asked?.on ?? foggy;
    if (this.#sim.info && !this.#hasUnits) this.#addUnits(this.#sim.info.unit_kinds);
  }

  /** Whether a click drops something instead of selecting. */
  get #armed(): boolean {
    return this.#drops.has(this.#drop.value) && !this.#drop.disabled;
  }

  #release(clientX: number, clientY: number): void {
    const drop = this.#drops.get(this.#drop.value);
    if (!drop || !this.#sim.info?.sandbox) return;
    const at = this.#view.groundAt(clientX, clientY);
    if (!at) return;
    const action = drop.action([Math.round(at.x * 100), Math.round(at.z * 100)]);
    this.#sim.call("command", { player: drop.player, action });
  }

  #dropPicker(): HTMLElement {
    const picker = document.createElement("label");
    this.#drop.name = "drop";
    this.#drop.add(new Option("nothing", ""));
    const shells = this.#group("Shells");
    for (const [name, shell] of Object.entries(SHELLS)) {
      shells.append(new Option(`${label(name, 1)} shell`, name));
      this.#drops.set(name, {
        player: PLAYER,
        action: (at_cm) => ({ explode: { at_cm, ...shell } }),
      });
    }
    // Letters are for giving orders again, and not for searching the list.
    this.#drop.addEventListener("change", () => this.#drop.blur());
    picker.append("Click the ground to drop ", this.#drop);
    return picker;
  }

  #addUnits(kinds: readonly { name: string }[]): void {
    this.#hasUnits = true;
    for (const [player, side] of [
      [ENEMY, "Enemy"],
      [PLAYER, "Own"],
    ] as const) {
      const group = this.#group(`${side} units`);
      for (const { name: kind } of kinds) {
        const value = `${side} ${kind}`;
        // The closed list shows only this, so it has to say whose it is.
        group.append(new Option(label(value.toLowerCase(), 1), value));
        this.#drops.set(value, { player, action: (at_cm) => ({ spawn: { kind, at_cm } }) });
      }
    }
  }

  #group(title: string): HTMLOptGroupElement {
    const group = document.createElement("optgroup");
    group.label = title;
    this.#drop.append(group);
    return group;
  }

  #overlay(text: string, show: (on: boolean) => void): HTMLElement {
    const [label, box] = [document.createElement("label"), document.createElement("input")];
    box.type = "checkbox";
    box.addEventListener("change", () => show(box.checked));
    label.append(box, ` ${text}`);
    return label;
  }
}
