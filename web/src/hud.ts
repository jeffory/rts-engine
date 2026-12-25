/** What the player has selected, along the bottom of the screen. */

import type { Selection } from "./input/selection.ts";
import type { UnitKind } from "./sim/module.ts";
import type { Snapshot } from "./sim/snapshot.ts";

export class Hud {
  readonly #panel = document.createElement("ul");
  readonly #selection: Selection;
  readonly #dig = document.createElement("button");
  #shown = "";

  constructor(selection: Selection, planTrench: () => void) {
    this.#selection = selection;
    this.#panel.id = "selection";
    this.#panel.hidden = true;
    this.#dig.type = "button";
    this.#dig.textContent = "Dig a trench (D)";
    this.#dig.addEventListener("click", planTrench);
    document.body.append(this.#panel);
  }

  update(snapshot: Snapshot | undefined, kinds: readonly UnitKind[]): void {
    const units = new Map<number, Set<number>>();
    for (let i = 0; i < (snapshot?.count ?? 0); i++) {
      const unit = snapshot?.unitIds[i] ?? -1;
      if (!this.#selection.has(unit)) continue;
      const kind = snapshot?.kindOf(i) ?? 0;
      units.set(kind, (units.get(kind) ?? new Set()).add(unit));
    }
    const entries = [...units].sort(([a], [b]) => a - b);
    const name = (kind: number) => label(kinds[kind]?.name ?? "?");
    const text = entries.map(([kind, set]) => `${set.size} ${name(kind)}`);
    // Rebuilt only when it reads differently, because this runs every frame.
    const key = text.join();
    if (key === this.#shown) return;
    this.#shown = key;
    this.#panel.hidden = text.length === 0;
    this.#panel.replaceChildren(
      ...entries.map(([kind, set]) => {
        const item = document.createElement("li");
        const count = document.createElement("b");
        count.textContent = String(set.size);
        item.append(count, ` ${name(kind)}`);
        return item;
      }),
      ...(entries.some(([kind]) => kinds[kind]?.digs) ? [this.#dig] : []),
    );
  }
}

/** "rifle_squad" reads as "Rifle squad". */
function label(name: string): string {
  const words = name.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
