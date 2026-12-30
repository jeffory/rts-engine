/** The start screen: the names of the battles over the field where the chosen one will be. */

import { SIDES } from "../content.ts";
import { icon } from "../icons.ts";
import { keys } from "../keys.ts";
import { make, makeButton, press, show, write } from "../sight/dom.ts";
import { hint, hintAt } from "../sight/key-hint.ts";
import { label } from "../words.ts";
import {
  BATTLES,
  type Brief,
  briefOn,
  change,
  NAMES,
  type Offer,
  opponents,
  type Tag,
  WATCHED,
} from "./battles.ts";
import { type Opponent, OpponentRow } from "./opponent.ts";

export interface StartUse {
  /** Where a point above the ground is on the page. */
  onPage(x: number, z: number, up: number): { x: number; y: number } | undefined;
  /** Another one has been chosen, or it is to be played in another way. */
  chose(battle: Offer): void;
  opponent: Opponent;
  begin(): void;
  settings(): void;
}

/** Whether the player fights in a match, or the computer does it for them. */
const WAYS = [
  { name: "Play", watches: false },
  { name: "Watch", watches: true },
];
/** What the two sides are called then. Whoever watches has none, and sees where they begin. */
const PLACES = {
  own: { played: "You play", watched: "South" },
  against: { played: "Against", watched: "North" },
};

/** Who can be chosen for a match, in one of two places. */
interface Row {
  who: "own" | "against";
  words: HTMLElement;
  element: HTMLElement;
  sides: ReadonlyMap<string, HTMLElement>;
}

interface Line {
  /** One for each two sides that can meet. */
  offers: readonly Offer[];
  /** Which one it was when the player last looked at this name. */
  last: Offer;
  name: HTMLElement;
  more: HTMLElement;
  rows: readonly Row[];
  /** In the order of `WAYS`, and none for a battle that the computer cannot play. */
  ways: readonly HTMLElement[];
  /** What the side of the player is like. */
  like: HTMLElement;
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
  #watches = false;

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

  /** Whether the computer is to play both sides. Only a match has two that it can play. */
  get watches(): boolean {
    return this.#watches && this.#chosen.own !== undefined;
  }

  /** For when it is not the player who chooses. */
  set watches(watches: boolean) {
    this.#watches = watches;
    this.#show();
  }

  key(event: KeyboardEvent): void {
    const battles = { ArrowUp: -1, ArrowDown: 1 }[event.code];
    const sides = { ArrowLeft: -1, ArrowRight: 1 }[event.code];
    if (battles || sides) event.preventDefault();
    if (event.repeat) return;
    const line = this.#lines.find(({ offers }) => offers.includes(this.#chosen));
    if (battles) this.#choose(after(this.#lines, line, battles)?.last);
    else if (sides && line) this.#next(line, event.shiftKey ? "against" : "own", sides);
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

  /** The side that comes so many places after the one that is chosen now. */
  #next({ offers, rows }: Line, who: Row["who"], by: number): void {
    const all = [...(rows.find((row) => row.who === who)?.sides.keys() ?? [])];
    const sides = who === "own" ? all : opponents(offers, this.#chosen);
    const side = after(sides, this.#chosen[who], by);
    if (side) this.#choose(change(offers, this.#chosen, { [who]: side }));
  }

  #choose(battle: Offer | undefined): void {
    if (!battle || battle === this.#chosen) return;
    this.chosen = battle;
    this.#use.chose(battle);
  }

  #show(): void {
    const { watches } = this;
    for (const { battle, tag, element } of this.#tags) {
      show(element, battle === this.#chosen && !(watches && tag.yours));
    }
    for (const line of this.#lines) {
      const chosen = line.offers.includes(this.#chosen);
      if (chosen) line.last = this.#chosen;
      press(line.name, chosen);
      show(line.more, chosen);
      const against = opponents(line.offers, line.last);
      for (const { who, words, element, sides } of line.rows) {
        const place = PLACES[who][this.#watches ? "watched" : "played"];
        write(words, place);
        element.setAttribute("aria-label", place);
        for (const [side, button] of sides) {
          press(button, side === line.last[who]);
          show(button, who === "own" || against.includes(side));
        }
      }
      line.ways.forEach((button, i) => {
        press(button, WAYS[i]?.watches === this.#watches);
      });
      write(line.like, SIDES[line.last.own ?? ""]?.about ?? "");
      show(line.like, !this.#watches);
      const watched = this.#watches && line.ways.length > 0;
      const brief = watched ? WATCHED : this.#briefs.get(line.last);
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
    const row = (who: Row["who"]): Row => {
      // In the same order in both rows.
      const all = new Set(offers.flatMap((offer) => offer.own ?? []));
      const names = [...all].filter((side) => offers.some((offer) => offer[who] === side));
      const sides = names.map((side) => {
        const button = makeButton("as", label(side, 1));
        button.addEventListener("click", () =>
          this.#choose(change(offers, line.last, { [who]: side })),
        );
        return [side, button] as const;
      });
      const words = make("span");
      const element = make("div", "sides", words, ...sides.map(([, button]) => button));
      element.setAttribute("role", "group");
      return { who, words, element, sides: new Map(sides) };
    };
    const rows = first.own ? [row("own"), row("against")] : [];
    const like = make("p", "like");
    const chooses = rows.map(({ element }) => element);
    const ways = rows.length > 0 ? this.#ways() : [];
    if (rows.length > 0) {
      const { opponent, chose } = this.#use;
      const way = make("div", "sides", make("span", "", "You"), ...ways);
      way.setAttribute("role", "group");
      way.setAttribute("aria-label", "You");
      chooses.unshift(way);
      chooses.push(new OpponentRow(opponent, () => chose(this.#chosen)).element, like);
    }
    const more = make("div", "more", ...chooses, about, facts, begin);
    const line: Line = { offers, last: first, name, more, rows, ways, like, about, facts };
    return [line];
  }

  #ways(): HTMLElement[] {
    return WAYS.map(({ name, watches }) => {
      const button = makeButton("way", name);
      button.addEventListener("click", () => {
        if (this.#watches === watches) return;
        this.watches = watches;
        this.#use.chose(this.#chosen);
      });
      return button;
    });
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
