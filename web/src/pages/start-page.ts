/** The start screen: the names of the battles over the field where the chosen one will be. */

import { icon } from "../icons.ts";
import { keys } from "../keys.ts";
import { make, makeButton, press, show } from "../sight/dom.ts";
import { hint, hintAt } from "../sight/key-hint.ts";
import { BATTLES, type Brief, briefOn, type Offer, type Tag } from "./battles.ts";

export interface StartUse {
  /** Where a point above the ground is on the page. */
  onPage(x: number, z: number, up: number): { x: number; y: number } | undefined;
  /** Another one has been chosen. */
  chose(battle: Offer): void;
  begin(): void;
  settings(): void;
}

interface Line {
  battle: Offer;
  name: HTMLElement;
  more: HTMLElement;
  tags: readonly { tag: Tag; element: HTMLElement }[];
}

export class StartPage {
  readonly element = make("section", "start");
  readonly #use: StartUse;
  #lines: readonly Line[] = [];
  #chosen: Offer = BATTLES[0];

  constructor(use: StartUse) {
    this.#use = use;
    this.element.tabIndex = -1;
    this.element.setAttribute("aria-label", "Battles");
  }

  /** There is nothing on it before that. */
  async load(): Promise<void> {
    if (this.#lines.length > 0) return;
    const briefs = await Promise.all(BATTLES.map(briefOn));
    this.#lines = BATTLES.map((battle, i) => this.#line(battle, briefs[i]));
    const settings = makeButton(
      "tool",
      icon("menu"),
      make("span", "", "Settings and keys"),
      hint("settings"),
    );
    settings.addEventListener("click", this.#use.settings);
    const list = make("nav", "names");
    list.append(...this.#lines.map(({ name, more }) => make("div", "battle", name, more)));
    this.element.replaceChildren(
      make("div", "shade"),
      ...this.#lines.flatMap(({ tags }) => tags.map(({ element }) => element)),
      make("h1", "game", document.title),
      list,
      make("div", "corner", settings),
    );
    this.#show();
  }

  get chosen(): Offer {
    return this.#chosen;
  }

  /** For when it is not the player who chooses. */
  set chosen(battle: Offer) {
    this.#chosen = battle;
    this.#show();
  }

  key(event: KeyboardEvent): void {
    const by = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.code];
    if (by) {
      event.preventDefault();
      const next = BATTLES.indexOf(this.#chosen) + by;
      if (!event.repeat) this.#choose(BATTLES[(next + BATTLES.length) % BATTLES.length]);
      return;
    }
    if (event.repeat) return;
    if (keys.released(event) === "settings") this.#use.settings();
    // On a button it presses that.
    else if (event.code === "Enter" && !(event.target instanceof HTMLButtonElement)) {
      this.#use.begin();
    }
  }

  /** Call once per drawn frame. The names of places stay with them. */
  frame(): void {
    const line = this.#lines.find(({ battle }) => battle === this.#chosen);
    for (const { tag, element } of line?.tags ?? []) {
      const at = this.#use.onPage(tag.x, tag.z, tag.up);
      element.classList.toggle("away", !at);
      if (at) element.style.translate = `${at.x.toFixed(1)}px ${at.y.toFixed(1)}px`;
    }
  }

  #choose(battle: Offer | undefined): void {
    if (!battle || battle === this.#chosen) return;
    this.chosen = battle;
    this.#use.chose(battle);
  }

  #show(): void {
    for (const { battle, name, more, tags } of this.#lines) {
      const chosen = battle === this.#chosen;
      press(name, chosen);
      show(more, chosen);
      for (const { element } of tags) show(element, chosen);
    }
  }

  #line(battle: Offer, brief: Brief | undefined): Line {
    const name = makeButton("name", make("i", "tick"), battle.name);
    name.addEventListener("click", () => {
      if (battle === this.#chosen) this.#use.begin();
      else this.#choose(battle);
    });
    const begin = makeButton("begin", "Begin", hintAt("Enter"));
    begin.addEventListener("click", this.#use.begin);
    const [about, facts] = [
      make("p", "", brief?.about ?? ""),
      make("p", "facts", brief?.facts ?? ""),
    ];
    const tags = battle.tags.map((tag) => {
      const words = make("div", "", make("b", "", tag.name), make("span", "", tag.more));
      const element = make("div", "tag", words);
      // Only there to be seen, and not in the order of what is read out.
      element.setAttribute("aria-hidden", "true");
      return { tag, element };
    });
    return { battle, name, more: make("div", "more", about, facts, begin), tags };
  }
}
