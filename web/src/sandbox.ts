/** What a player can do in the sandbox: put units and shells on the field, and lift the fog. */

import { PLAYER, type Player } from "./player.ts";
import type { View } from "./render/view.ts";
import { make, show } from "./sight/dom.ts";
import type { SimClient } from "./sim/client.ts";
import { selectable } from "./sim/kinds.ts";
import type { Action, BattleInfo, UnitKind } from "./sim/module.ts";
import { label } from "./words.ts";

const SHELLS = {
  light: { radius_cm: 180, depth_cm: 60 },
  mortar: { radius_cm: 300, depth_cm: 100 },
  heavy: { radius_cm: 520, depth_cm: 200 },
} as const;

/** Every scenario has the enemy as this player. */
const ENEMY = 1;

type At = [x: number, z: number];

export class SandboxPanel {
  readonly element: HTMLElement;
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #drop = make("select");
  readonly #fog = make("input");
  /** What the fog was set to, in which battle. Until it is so, the box says it anyway. */
  #asked: { on: boolean; in: BattleInfo | undefined } | undefined;
  /** What a click does for each choice in the list. */
  readonly #drops = new Map<string, { player: number; action: (at: At) => Action }>();
  #hasUnits = false;

  constructor(view: View, sim: SimClient, surface: HTMLElement, player: Player) {
    [this.#view, this.#sim] = [view, sim];
    this.#drop.name = "drop";
    this.#drop.add(new Option("Nothing", ""));
    this.#addShells();
    // Letters are for giving orders again, and not for searching the list.
    this.#drop.addEventListener("change", () => this.#drop.blur());
    this.#fog.type = "checkbox";
    this.#fog.addEventListener("change", () => {
      const on = this.#fog.checked;
      this.#asked = { on, in: sim.info };
      sim.call("command", { player: PLAYER, action: { fog: { on } } });
      this.#fog.blur();
    });
    this.element = make(
      "form",
      "sandbox",
      make("label", "", "Click puts down", this.#drop),
      make("label", "", this.#fog, "Fog of war"),
    );
    const drops = () => this.#drops.has(this.#drop.value) && !this.#drop.disabled;
    player.sandbox = {
      get active() {
        return drops();
      },
      stop: () => {
        this.#drop.value = "";
      },
    };
    surface.addEventListener("pointerdown", (event) => {
      if (event.button === 0) this.#release(event.clientX, event.clientY);
    });
  }

  /** Call once per drawn frame. */
  frame(): void {
    const { info } = this.#sim;
    const here = info?.sandbox === true;
    show(this.element, here);
    this.#drop.disabled = this.#fog.disabled = !here;
    if (!here) return;
    const { foggy } = this.#view.terrain.seen;
    if (this.#asked?.on === foggy || this.#asked?.in !== info) this.#asked = undefined;
    this.#fog.checked = this.#asked?.on ?? foggy;
    if (!this.#hasUnits) this.#addUnits(info.unit_kinds);
  }

  #release(clientX: number, clientY: number): void {
    const drop = this.#drops.get(this.#drop.value);
    if (!drop || this.#drop.disabled) return;
    const at = this.#view.groundAt(clientX, clientY);
    if (!at) return;
    const action = drop.action([Math.round(at.x * 100), Math.round(at.z * 100)]);
    this.#sim.call("command", { player: drop.player, action });
  }

  #addShells(): void {
    const shells = this.#group("Shells");
    for (const [name, shell] of Object.entries(SHELLS)) {
      shells.append(new Option(`${label(name, 1)} shell`, name));
      this.#drops.set(name, {
        player: PLAYER,
        action: (at_cm) => ({ explode: { at_cm, ...shell } }),
      });
    }
  }

  #addUnits(kinds: readonly UnitKind[]): void {
    this.#hasUnits = true;
    for (const [player, side] of [
      [ENEMY, "Enemy"],
      [PLAYER, "Own"],
    ] as const) {
      const group = this.#group(`${side} units`);
      for (const { name: kind } of selectable(kinds)) {
        const value = `${side} ${kind}`;
        // The closed list shows only this, so it has to say whose it is.
        group.append(new Option(`${side} ${label(kind, 1).toLowerCase()}`, value));
        this.#drops.set(value, { player, action: (at_cm) => ({ spawn: { kind, at_cm } }) });
      }
    }
  }

  #group(title: string): HTMLOptGroupElement {
    const group = make("optgroup");
    group.label = title;
    this.#drop.append(group);
    return group;
  }
}
