/**
 * The saved groups on a scale at the left edge, and below them the engineers who
 * have nothing to do. Most of it shows only while the player wants to see it.
 */

import { icon } from "../icons.ts";
import type { Box } from "../input/pick-units.ts";
import type { Selection } from "../input/selection.ts";
import type { UnitKind } from "../sim/module.ts";
import { label } from "../words.ts";
import { explain, make, makeButton, measure, press, show, write } from "./dom.ts";
import { levelOf } from "./health-scale.ts";
import { hint } from "./key-hint.ts";
import { mark } from "./pictures.ts";
import { Quiet } from "./quiet.ts";
import { RankMark } from "./rank.ts";
import { type Roster, type Summary, summarise } from "./roster.ts";

export interface LadderActions {
  /** Selects a group. With `go` the camera moves there too. */
  recall(group: number, go: boolean): void;
  /** Goes to the next engineers who have nothing to do. */
  nextIdle(): void;
  /** Whether the next click belongs to a tool. */
  busy(): boolean;
}

type Kinds = readonly UnitKind[];
const GROUPS = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;
/** How long the line of a group shows when that has been saved. */
const SAVED_MS = 2200;

class Rung {
  readonly #group: number;
  readonly number: HTMLElement;
  readonly #kind = make("span", "kind");
  readonly #size = make("span", "size");
  readonly #left = make("i");
  readonly #rank = new RankMark();
  readonly element: HTMLButtonElement;
  #shown = -1;
  /** Until when it shows as one that was just saved. */
  #fresh = 0;

  constructor(group: number, recall: LadderActions["recall"]) {
    this.#group = group;
    this.number = make("b", "", String(group));
    this.element = makeButton(
      "rung",
      make("i", "tick"),
      this.number,
      this.#kind,
      this.#size,
      make("span", "health", this.#left),
      make("span", "burst", icon("fire")),
      make("span", "weak", icon("back")),
      this.#rank.element,
    );
    this.element.addEventListener("click", ({ detail }) => recall(group, detail === 2));
  }

  saved(now: number): void {
    this.#fresh = now + SAVED_MS;
    this.element.classList.add("fresh");
  }

  frame(now: number): void {
    if (this.#fresh === 0 || now < this.#fresh) return;
    this.#fresh = 0;
    this.element.classList.remove("fresh");
  }

  update(summary: Summary | undefined, kinds: Kinds, selected: boolean): void {
    show(this.element, summary !== undefined);
    this.element.classList.toggle("hit", summary?.struck === true);
    press(this.element, selected);
    if (!summary) return;
    const { kind, size, strength, struck, pinned, weak, best } = summary;
    this.element.classList.toggle("should-go", weak > 0);
    const name = kinds[kind]?.name ?? "?";
    if (kind !== this.#shown) {
      this.#shown = kind;
      this.#kind.replaceChildren(mark(name));
    }
    write(this.#size, `×${size}`);
    const some = best && best.count < size ? best.count : 0;
    this.#rank.update(best && { level: best.level, percent: 0 }, some);
    measure(this.#left, strength);
    const level = levelOf(strength);
    if (this.#left.className !== level) this.#left.className = level;
    const trouble = pinned > 0 ? `, ${pinned} pinned down` : struck ? ", under fire" : "";
    const advice = weak > 0 ? `, ${weak} should fall back` : "";
    explain(
      this.element,
      `Group ${this.#group}: ${size}, most of them ${label(name, 2).toLowerCase()}, ` +
        `${strength}%${trouble}${advice}. Click selects it, a double click goes there`,
    );
  }
}

export class Ladder {
  readonly element = make("nav", "ladder");
  readonly #groups = make("div", "rungs");
  readonly #rungs: readonly Rung[];
  readonly #count = make("b");
  readonly #idle: HTMLButtonElement;
  readonly #picture = make("span", "kind");
  /** Of which kind the first one with nothing to do is. */
  #shown = -1;
  readonly #quiet: Quiet;
  #open = false;

  constructor(actions: LadderActions) {
    this.#rungs = GROUPS.map((group) => new Rung(group, actions.recall));
    this.#groups.append(...this.#rungs.map(({ element }) => element));
    this.#idle = makeButton(
      "rung idle",
      make("i", "tick"),
      this.#count,
      this.#picture,
      make("span", "size", "idle"),
      hint("idle", "small"),
    );
    explain(this.#idle, "Builders with nothing to do. Each click goes to the next ones");
    this.#idle.addEventListener("click", actions.nextIdle);
    this.element.setAttribute("aria-label", "Groups");
    this.element.append(this.#groups, this.#idle);
    this.element.hidden = true;
    this.#quiet = new Quiet({ box: (open) => this.#box(open), busy: actions.busy });
    this.element.addEventListener("focusin", ({ target }) => {
      this.#quiet.walked = target instanceof Element && target.matches(":focus-visible");
    });
  }

  /** Shows all of it for a few seconds, or only the numbers again. */
  toggle(): void {
    this.#quiet.toggle();
  }

  /** Shows the line of a group for a moment. */
  saved(group: number): void {
    this.#rungs[group - 1]?.saved(performance.now());
  }

  /**
   * Call once per drawn frame, before anything on the page has changed: while the
   * mouse is near, this measures where the numbers are.
   */
  frame(now: number): void {
    // Nobody is told when a button that has the keyboard is hidden.
    this.#quiet.walked &&= this.element.contains(document.activeElement);
    const open = this.#quiet.frame(now);
    if (open !== this.#open) this.element.classList.toggle("open", open);
    this.#open = open;
    for (const rung of this.#rungs) rung.frame(now);
  }

  /** What can be seen of it. */
  #box(open: boolean): Box | undefined {
    if (open) return this.element.getBoundingClientRect();
    const rungs = this.#rungs.filter(({ element }) => !element.hidden);
    const parts = rungs.map(({ number }) => number);
    if (!this.#idle.hidden) parts.push(this.#picture);
    if (parts.length === 0) return undefined;
    const boxes = parts.map((part) => part.getBoundingClientRect());
    return {
      left: Math.min(...boxes.map(({ left }) => left)),
      top: Math.min(...boxes.map(({ top }) => top)),
      right: Math.max(...boxes.map(({ right }) => right)),
      bottom: Math.max(...boxes.map(({ bottom }) => bottom)),
    };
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
    const [first, ...others] = roster.idle(player);
    const kind = roster.units.get(first ?? -1)?.kind;
    if (kind !== undefined && kind !== this.#shown) {
      this.#shown = kind;
      this.#picture.replaceChildren(mark(kinds[kind]?.name ?? "?"));
    }
    show(this.#groups, any);
    show(this.#idle, first !== undefined);
    write(this.#count, first === undefined ? "0" : String(1 + others.length));
    show(this.element, any || first !== undefined);
  }
}
