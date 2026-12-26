/**
 * The saved groups on a scale at the left edge, and below them the engineers who
 * have nothing to do. Not there at all while there is nothing to show.
 */

import { icon } from "../icons.ts";
import type { Selection } from "../input/selection.ts";
import type { UnitKind } from "../sim/module.ts";
import { label } from "../words.ts";
import { explain, make, makeButton, measure, press, show, write } from "./dom.ts";
import { levelOf } from "./health-scale.ts";
import { hint } from "./key-hint.ts";
import { mark } from "./pictures.ts";
import { type Roster, type Summary, summarise } from "./roster.ts";

export interface LadderActions {
  /** Selects a group. With `go` the camera moves there too. */
  recall(group: number, go: boolean): void;
  /** Goes to the next engineers who have nothing to do. */
  nextIdle(): void;
}

type Kinds = readonly UnitKind[];
const GROUPS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

class Rung {
  readonly #group: number;
  readonly #kind = make("span", "kind");
  readonly #size = make("span", "size");
  readonly #left = make("i");
  readonly element: HTMLButtonElement;
  #shown = -1;

  constructor(group: number, recall: LadderActions["recall"]) {
    this.#group = group;
    this.element = makeButton(
      "rung",
      make("i", "tick"),
      make("b", "", String(group)),
      this.#kind,
      this.#size,
      make("span", "health", this.#left),
      make("span", "burst", icon("fire")),
    );
    this.element.addEventListener("click", ({ detail }) => recall(group, detail === 2));
  }

  update(summary: Summary | undefined, kinds: Kinds, selected: boolean): void {
    const { classList } = this.element;
    classList.toggle("empty", !summary);
    if (this.element.disabled !== !summary) this.element.disabled = !summary;
    classList.toggle("hit", summary?.struck === true);
    press(this.element, selected);
    if (!summary) {
      explain(this.element, `Group ${this.#group} is empty`);
      return;
    }
    const { kind, size, strength, struck, pinned } = summary;
    const name = kinds[kind]?.name ?? "?";
    if (kind !== this.#shown) {
      this.#shown = kind;
      this.#kind.replaceChildren(mark(name));
    }
    write(this.#size, `×${size}`);
    measure(this.#left, strength);
    const level = levelOf(strength);
    if (this.#left.className !== level) this.#left.className = level;
    const trouble = pinned > 0 ? `, ${pinned} pinned down` : struck ? ", under fire" : "";
    explain(
      this.element,
      `Group ${this.#group}: ${size}, most of them ${label(name, 2).toLowerCase()}, ` +
        `${strength}%${trouble}. Click selects it, a double click goes there`,
    );
  }
}

export class Ladder {
  readonly element = make("nav", "ladder");
  readonly #groups = make("div", "rungs");
  readonly #rungs: readonly Rung[];
  readonly #count = make("b");
  readonly #idle: HTMLButtonElement;

  constructor(actions: LadderActions) {
    this.#rungs = GROUPS.map((group) => new Rung(group, actions.recall));
    this.#groups.append(...this.#rungs.map(({ element }) => element));
    this.#idle = makeButton(
      "rung idle",
      make("i", "tick"),
      this.#count,
      make("span", "kind", mark("engineer_squad")),
      make("span", "size", "idle"),
      hint("idle", "small"),
    );
    explain(this.#idle, "Engineers with nothing to do. Each click goes to the next ones");
    this.#idle.addEventListener("click", actions.nextIdle);
    this.element.setAttribute("aria-label", "Groups");
    this.element.append(this.#groups, this.#idle);
    this.element.hidden = true;
  }

  update(selection: Selection, roster: Roster, kinds: Kinds, player: number): void {
    const { groups, units } = selection;
    let any = false;
    this.#rungs.forEach((rung, i) => {
      const group = groups.get(GROUPS[i] ?? 0) ?? [];
      const summary = summarise(group, roster, kinds);
      any ||= summary !== undefined;
      const same = group.length === units.length && group.every((unit, k) => unit === units[k]);
      rung.update(summary, kinds, summary !== undefined && same);
    });
    const idle = roster.idle(player).length;
    show(this.#groups, any);
    show(this.#idle, idle > 0);
    write(this.#count, String(idle));
    show(this.element, any || idle > 0);
  }
}
