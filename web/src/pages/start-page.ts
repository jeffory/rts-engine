/** The start screen: the names of the battles over the field where the chosen one will be. */

import { icon } from "../icons.ts";
import { keys } from "../keys.ts";
import { make, makeButton, press, show, write } from "../sight/dom.ts";
import { hint, hintAt } from "../sight/key-hint.ts";
import { BATTLES, type Brief, briefOn, NAMES, type Offer, type Tag } from "./battles.ts";

export interface StartUse {
  /** Where a point above the ground is on the page. */
  onPage(x: number, z: number, up: number): { x: number; y: number } | undefined;
  /** Another one has been chosen. */
  chose(battle: Offer): void;
  begin(): void;
  settings(): void;
}

interface Line {
  /** One for each side that can be played. */
  offers: readonly Offer[];
  /** Which one it was when the player last looked at this name. */
  last: Offer;
  name: HTMLElement;
  more: HTMLElement;
  sides: readonly HTMLElement[];
  about: HTMLElement;
  facts: HTMLElement;
}

export class StartPage {
  readonly element = make("section", "start");
  readonly #use: StartUse;
  #lines: readonly Line[] = [];
  #briefs = new Map<Offer, Brief>();
  #tags: readonly { battle: Offer; tag: Tag; element: HTMLElement }[] = [];
  #chosen: Offer = BATTLES[0];

  constructor(use: StartUse) {
    this.#use = use;
    this.element.tabIndex = -1;
    this.element.setAttribute("aria-label", "Battles");
  }

  /** There is nothing on it before that. */
  async load(): Promise<void> {
    if (this.#lines.length > 0) return;
    const briefs = BATTLES.map(async (battle) => [battle, await briefOn(battle)] as const);
    this.#briefs = new Map(await Promise.all(briefs));
    this.#lines = NAMES.flatMap((offers) => this.#line(offers));
    this.#tags = BATTLES.flatMap((battle) =>
      battle.tags.map((tag) => ({ battle, tag, element: written(tag) })),
    );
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
      ...this.#tags.map(({ element }) => element),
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
    const battles = { ArrowUp: -1, ArrowDown: 1 }[event.code];
    const sides = { ArrowLeft: -1, ArrowRight: 1 }[event.code];
    if (battles || sides) event.preventDefault();
    if (event.repeat) return;
    const line = this.#lines.find(({ offers }) => offers.includes(this.#chosen));
    if (battles) this.#choose(after(this.#lines, line, battles)?.last);
    else if (sides) this.#choose(after(line?.offers ?? [], this.#chosen, sides));
    if (battles || sides) return;
    if (keys.released(event) === "settings") this.#use.settings();
    // On a button it presses that.
    else if (event.code === "Enter" && !(event.target instanceof HTMLButtonElement)) {
      this.#use.begin();
    }
  }

  /** Call once per drawn frame. The names of places stay with them. */
  frame(): void {
    for (const { battle, tag, element } of this.#tags) {
      if (battle !== this.#chosen) continue;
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
    for (const { battle, element } of this.#tags) show(element, battle === this.#chosen);
    for (const line of this.#lines) {
      const chosen = line.offers.includes(this.#chosen);
      if (chosen) line.last = this.#chosen;
      press(line.name, chosen);
      show(line.more, chosen);
      line.offers.forEach((offer, i) => {
        const side = line.sides[i];
        if (side) press(side, offer === line.last);
      });
      const brief = this.#briefs.get(line.last);
      write(line.about, brief?.about ?? "");
      write(line.facts, brief?.facts ?? "");
    }
  }

  #line(offers: readonly Offer[]): Line[] {
    const [first] = offers;
    if (!first) return [];
    const name = makeButton("name", make("i", "tick"), first.name);
    name.addEventListener("click", () => {
      if (offers.includes(this.#chosen)) this.#use.begin();
      else this.#choose(line.last);
    });
    const begin = makeButton("begin", "Begin", hintAt("Enter"));
    begin.addEventListener("click", this.#use.begin);
    const [about, facts] = [make("p"), make("p", "facts")];
    const sides = offers.flatMap((offer) => {
      if (!offer.as) return [];
      const side = makeButton("as", offer.as);
      side.addEventListener("click", () => this.#choose(offer));
      return [side];
    });
    const row = make("div", "sides", make("span", "", "You play"), ...sides);
    const more = make("div", "more", ...(sides.length > 0 ? [row] : []), about, facts, begin);
    const line: Line = { offers, last: first, name, more, sides, about, facts };
    return [line];
  }
}

/** The one that comes so many places later, and round again at the end. */
function after<T>(all: readonly T[], one: T | undefined, by: number): T | undefined {
  return all[(all.indexOf(one as T) + by + all.length) % all.length];
}

function written({ name, more }: Tag): HTMLElement {
  const element = make("div", "tag", make("div", "", make("b", "", name), make("span", "", more)));
  // Only there to be seen, and not in the order of what is read out.
  element.setAttribute("aria-hidden", "true");
  return element;
}
