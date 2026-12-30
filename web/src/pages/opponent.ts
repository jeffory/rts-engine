/** How well the computer plays in a match. The numbers are in the plan of each side. */

import { keep, recall, type Shelf } from "../kept.ts";
import { make, makeButton, press, write } from "../sight/dom.ts";

const KEPT = "opponent";

export const LEVELS: readonly { name: string; level?: string; about: string }[] = [
  { name: "Easier", level: "easier", about: "Comes later, and with fewer" },
  { name: "Normal", about: "" },
  { name: "Harder", level: "harder", about: "Earns no more, but plays better" },
];

/** What the player wants, which the browser remembers. */
export class Opponent {
  readonly #shelf: Shelf;
  #level: string | undefined;

  constructor(from: Shelf) {
    this.#shelf = from;
    const kept = recall(from, KEPT).get("level");
    this.#level = LEVELS.find(({ level }) => level === kept)?.level;
  }

  /** The usual one has no name. */
  get level(): string | undefined {
    return this.#level;
  }

  set level(level: string | undefined) {
    this.#level = level;
    keep(this.#shelf, KEPT, { level });
  }
}

interface Played {
  skirmish?: { sides: { computer?: boolean; plays?: string }[] };
}

/** The scenario with the computer on that level. If it is only `watched`, it plays every side. */
export function playedOn(text: string, level: string | undefined, watched = false): string {
  const scenario = JSON.parse(text) as Played;
  if ((!level && !watched) || !scenario.skirmish) return text;
  for (const side of scenario.skirmish.sides) {
    if (watched) side.computer = true;
    if (level && side.computer) side.plays = level;
  }
  return JSON.stringify(scenario);
}

/** A line of the start screen where that is chosen. */
export class OpponentRow {
  readonly element = make("div", "sides", make("span", "", "Level"));
  readonly #opponent: Opponent;
  readonly #about = make("span", "how-about");
  readonly #buttons: readonly HTMLElement[];

  constructor(opponent: Opponent, changed: () => void) {
    this.#opponent = opponent;
    this.#buttons = LEVELS.map(({ name, level }) => {
      const button = makeButton("how", name);
      button.addEventListener("click", () => {
        if (opponent.level === level) return;
        opponent.level = level;
        this.#show();
        changed();
      });
      return button;
    });
    this.element.append(...this.#buttons, this.#about);
    this.element.setAttribute("role", "group");
    this.element.setAttribute("aria-label", "Level");
    this.#show();
  }

  #show(): void {
    LEVELS.forEach(({ level, about }, i) => {
      const [button, chosen] = [this.#buttons[i], level === this.#opponent.level];
      if (button) press(button, chosen);
      if (chosen) write(this.#about, about);
    });
  }
}
