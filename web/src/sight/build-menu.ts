/**
 * What engineers can put up, in the place of their orders while the player
 * chooses. One group is shown at a time, but the keys of all of them work.
 */

import {
  type Choice,
  type Crew,
  choiceAt,
  followers,
  GROUPS,
  type Group,
  groupOf,
  nextGroup,
  offered,
} from "../buildings.ts";
import { cardFor } from "../cards/subjects.ts";
import { keys } from "../keys.ts";
import { Price } from "../match/price.ts";
import { lacks, needsOf, priceOf, type Stand, waitFor } from "../match/stand.ts";
import type { BattleInfo } from "../sim/module.ts";
import { label } from "../words.ts";
import { make, makeButton, measure, press, show } from "./dom.ts";
import { hint, hintAt } from "./key-hint.ts";
import { filling } from "./pictures.ts";

export class BuildMenu {
  readonly element = make("section", "build-menu");
  readonly #choose: (kind: string) => void;
  readonly #tabs = new Map<string, HTMLButtonElement>();
  readonly #buttons = new Map<string, HTMLButtonElement>();
  /** Only in a match. */
  readonly #prices = new Map<string, Price>();
  /** From what one of them needs, which is further left, to itself. */
  readonly #arrows = new Map<string, HTMLElement>();
  #dear: ReadonlySet<string> = new Set();
  /** What needs something else first, with the words for it. */
  #locked: ReadonlyMap<string, string> = new Map();
  #stand: Stand | undefined;
  readonly #next = make("span", "next", hint("kind"), " the next");
  #battle: BattleInfo | undefined;
  #groups: readonly Group[] = [];
  #digs = false;
  #crew: Crew | undefined;
  #shown: Group | undefined;
  #active = false;
  /** The kind that a place is being looked for, now and when it was last drawn. */
  readonly #placed: () => string | undefined;
  #drawn: string | undefined;

  constructor(
    choose: (kind: string) => void,
    placed: () => string | undefined,
    /** For one that needs something else first, or costs too much. */
    refused: (kind: string) => void,
  ) {
    this.#choose = (kind) =>
      this.#locked.has(kind) || this.#dear.has(kind) ? refused(kind) : choose(kind);
    this.#placed = placed;
    this.element.setAttribute("aria-label", "What to build");
    this.element.hidden = true;
    const [tabs, all] = [make("div", "build-groups"), make("div", "build-row")];
    for (const { name, choices } of GROUPS) {
      const tab = makeButton("build-group", name);
      tab.addEventListener("click", () => this.#turnTo(this.#groups.find((g) => g.name === name)));
      this.#tabs.set(name, tab);
      tabs.append(tab);
      for (const choice of choices) all.append(this.#button(choice));
    }
    tabs.append(this.#next);
    this.element.append(tabs, all);
    // Before everybody else, because these keys are for something else otherwise.
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
  }

  /** Whether the player is choosing. */
  get active(): boolean {
    return this.#active;
  }

  start(): void {
    this.#active = true;
    this.#update();
  }

  stop(): void {
    this.#active = false;
    this.#update();
  }

  /**
   * Call once per frame, with what there is in this battle, whether somebody selected
   * digs, and how it stands in a match.
   */
  frame(battle: BattleInfo | undefined, digs: boolean, stand?: Stand, crew?: Crew): void {
    if (stand !== this.#stand || battle !== this.#battle) this.#showPrices(battle, stand);
    const { tunnels = false, others = false } = crew ?? {};
    const same = tunnels === this.#crew?.tunnels && others === this.#crew.others;
    const changed = battle !== this.#battle || digs !== this.#digs || !same;
    if (!changed && this.#placed() === this.#drawn) return;
    if (changed) {
      [this.#battle, this.#digs, this.#crew] = [battle, digs, { tunnels, others }];
      const ours = battle?.skirmish?.sides.find(({ computer }) => !computer);
      const before = this.#shown?.name;
      // With nobody who builds it shows everything.
      this.#groups = battle
        ? offered(battle, digs, ours, tunnels || others ? crew : undefined)
        : [];
      this.#shown = this.#groups.find(({ name }) => name === before) ?? this.#groups[0];
      const following = followers(this.#groups, battle?.structures ?? [], ours);
      for (const [kind, arrow] of this.#arrows) {
        const back = following.get(kind) ?? 0;
        show(arrow, back > 0);
        // It goes over whatever stands between the two.
        arrow.classList.toggle("over", back > 1);
        arrow.style.setProperty("--back", String(back));
      }
    }
    this.#update();
  }

  /** Whether it is there. Several keys can come between two frames. */
  get #open(): boolean {
    return this.#active || this.#placed() !== undefined;
  }

  #button({ kind, key }: Choice): HTMLButtonElement {
    const words = make("span", "name", label(kind, 1));
    const [price, arrow] = [new Price(), make("i", "arrow")];
    price.element.hidden = true;
    arrow.hidden = true;
    this.#arrows.set(kind, arrow);
    this.#prices.set(kind, price);
    const button = makeButton(
      "to-build",
      filling(kind),
      make("i", "stroke"),
      hintAt(key, "small"),
      words,
      price.element,
      arrow,
    );
    button.addEventListener("click", () => this.#choose(kind));
    cardFor(button, () => ({ about: "building", kind, lacks: this.#locked.get(kind) ?? "" }));
    this.#buttons.set(kind, button);
    return button;
  }

  #showPrices(battle: BattleInfo | undefined, stand: Stand | undefined): void {
    this.#stand = stand;
    const [dear, locked] = [new Set<string>(), new Map<string, string>()];
    for (const [kind, tag] of this.#prices) {
      const at = battle?.structures.findIndex(({ name }) => name === kind) ?? -1;
      const price = stand && priceOf(stand, at);
      show(tag.element, price !== undefined);
      const missing = stand && battle ? lacks(stand, needsOf(stand, at), battle.structures) : "";
      if (missing) locked.set(kind, missing);
      // Whoever cannot have it yet has no use for when they could pay for it.
      const wait = price === undefined || !stand || missing ? "" : waitFor(price, stand.ledger);
      if (wait) dear.add(kind);
      const button = this.#buttons.get(kind);
      button?.classList.toggle("locked", missing !== "");
      button?.classList.toggle("dear", wait !== "");
      if (price === undefined || !stand) continue;
      tag.update(price, wait);
      if (button) measure(button, Math.min(100, Math.floor((100 * stand.ledger.supplies) / price)));
    }
    this.#dear = dear;
    this.#locked = locked;
  }

  #turnTo(group: Group | undefined): void {
    this.#shown = group;
    this.#update();
  }

  #update(): void {
    this.#drawn = this.#placed();
    show(this.element, this.#open);
    show(this.#next, this.#groups.length > 1);
    const there = new Set(this.#groups.map(({ name }) => name));
    for (const [name, tab] of this.#tabs) {
      show(tab, there.has(name));
      press(tab, name === this.#shown?.name);
    }
    const row = new Set(this.#shown?.choices.map(({ kind }) => kind));
    for (const [kind, button] of this.#buttons) {
      show(button, row.has(kind));
      press(button, kind === this.#drawn);
    }
  }

  #key(event: KeyboardEvent): void {
    if (!this.#open) return;
    // With Shift, digits save a group.
    const choice = event.shiftKey ? undefined : choiceAt(this.#groups, keys.at(event) ?? "");
    const turns = keys.wish(event) === "kind" && this.#groups.length > 1;
    if (!choice && !turns) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!choice) {
      this.#turnTo(nextGroup(this.#groups, this.#shown, event.shiftKey ? -1 : 1));
    } else if (!event.repeat) {
      this.#turnTo(groupOf(this.#groups, choice.kind));
      this.#choose(choice.kind);
    }
  }
}
