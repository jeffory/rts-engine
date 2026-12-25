/** What the player has selected, along the bottom of the screen. */

import type { Selection } from "./input/selection.ts";
import type { UnitKind } from "./sim/module.ts";
import { healthIn, isInside, isPinned, isSuppressed, type Snapshot } from "./sim/snapshot.ts";

interface Group {
  units: Set<number>;
  /** Added up over everyone, in percent of one. */
  health: number;
  suppressed: Set<number>;
  pinned: Set<number>;
  inside: Set<number>;
}

export interface HudActions {
  attack(): void;
  planTrench(): void;
  planStructure(): void;
}

export class Hud {
  readonly #panel = document.createElement("div");
  readonly #list = document.createElement("ul");
  readonly #selection: Selection;
  readonly #dig = button("Dig a trench", "D");
  readonly #build = button("Build a bunker", "B");
  readonly #attack = button("Attack-move", "A");
  #shown = "";

  constructor(selection: Selection, actions: HudActions) {
    this.#selection = selection;
    this.#panel.id = "selection";
    this.#panel.hidden = true;
    this.#attack.addEventListener("click", actions.attack);
    this.#dig.addEventListener("click", actions.planTrench);
    this.#build.addEventListener("click", actions.planStructure);
    this.#panel.append(this.#list, this.#attack, this.#dig, this.#build);
    document.body.append(this.#panel);
  }

  /** The button of the tool in use looks pressed. */
  set using(tool: "attack" | "trench" | "structure" | undefined) {
    this.#attack.setAttribute("aria-pressed", String(tool === "attack"));
    this.#dig.setAttribute("aria-pressed", String(tool === "trench"));
    this.#build.setAttribute("aria-pressed", String(tool === "structure"));
  }

  update(snapshot: Snapshot | undefined, kinds: readonly UnitKind[]): void {
    const groups = new Map<number, Group>();
    for (let i = 0; i < (snapshot?.count ?? 0); i++) {
      const unit = snapshot?.unitIds[i] ?? -1;
      if (!this.#selection.has(unit)) continue;
      const kind = snapshot?.kindOf(i) ?? 0;
      const group = groups.get(kind) ?? {
        units: new Set(),
        health: 0,
        suppressed: new Set(),
        pinned: new Set(),
        inside: new Set(),
      };
      groups.set(kind, group);
      group.units.add(unit);
      group.health += healthIn(snapshot?.state[i] ?? 0);
      const packed = snapshot?.packed[i] ?? 0;
      if (isInside(packed)) group.inside.add(unit);
      if (isPinned(packed)) group.pinned.add(unit);
      else if (isSuppressed(packed)) group.suppressed.add(unit);
    }
    const rows = [...groups]
      .sort(([a], [b]) => a - b)
      .map(([kind, { units, health, suppressed, pinned, inside }]) => {
        const full = units.size * (kinds[kind]?.members ?? 1);
        return {
          count: units.size,
          name: label(kinds[kind]?.name ?? "?", units.size),
          strength: Math.max(1, Math.round(health / full)),
          state: trouble(units.size, suppressed.size, pinned.size),
          place: inside.size > 0 ? `${some(units.size, inside.size)}in a bunker` : "",
          pinned: pinned.size > 0,
        };
      });
    // Rebuilt only when it reads differently, because this runs all the time.
    const key = JSON.stringify(rows);
    if (key === this.#shown) return;
    this.#shown = key;
    this.#panel.hidden = rows.length === 0;
    const any = (able: (kind: UnitKind) => boolean) =>
      [...groups.keys()].some((kind) => kinds[kind] && able(kinds[kind]));
    this.#dig.hidden = !any(({ digs }) => digs);
    this.#build.hidden = !any(({ can_build }) => can_build);
    this.#list.replaceChildren(
      ...rows.map(({ count, name, strength, state, place, pinned }) => {
        const item = document.createElement("li");
        const title = document.createElement("span");
        const number = document.createElement("b");
        number.textContent = String(count);
        title.append(number, ` ${name}`);
        const bar = document.createElement("meter");
        Object.assign(bar, { min: 0, max: 100, low: 35, high: 70, optimum: 100, value: strength });
        bar.title = `Strength ${strength}%`;
        const note = document.createElement("em");
        note.textContent = state;
        note.classList.toggle("pinned", pinned);
        const where = document.createElement("small");
        where.textContent = place;
        item.append(title, bar, where, note);
        return item;
      }),
    );
  }
}

function button(text: string, key: string): HTMLButtonElement {
  const made = document.createElement("button");
  made.type = "button";
  made.textContent = `${text} (${key})`;
  return made;
}

/** Says what is wrong with squads, or nothing. */
function trouble(all: number, suppressed: number, pinned: number): string {
  if (pinned > 0) return `${some(all, pinned)}pinned down`;
  return suppressed > 0 ? `${some(all, suppressed)}under heavy fire` : "";
}

/** The number, unless it is all of them. */
function some(all: number, count: number): string {
  return count === all ? "" : `${count} `;
}

/** "rifle_squad" reads as "Rifle squad", or "Rifle squads" if there are more. */
export function label(name: string, count: number): string {
  const words = name.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1) + (count === 1 ? "" : "s");
}
