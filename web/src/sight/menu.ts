/** The mark at the upper right: what can be done with the battle, and the list of all keys. */

import { keys } from "../keys.ts";
import { make, makeButton } from "./dom.ts";
import { Flap } from "./flap.ts";
import { hint } from "./key-hint.ts";
import { LIST, type Row } from "./key-list.ts";

export const AGAIN = "KeyR";

export class Menu {
  readonly #flap = new Flap("Menu and keys", "menu", "settings");
  readonly #again: () => void;
  readonly element = this.#flap.element;

  /** `again` begins the battle once more. `buttons` are shown next to that. */
  constructor(again: () => void, buttons: readonly HTMLButtonElement[]) {
    this.#again = again;
    const start = makeButton("", "Start again", make("kbd", "", "R"));
    start.addEventListener("click", () => this.#restart());
    const { panel } = this.#flap;
    panel.id = "menu";
    const deeds = make("div", "deeds", start, ...buttons);
    const all = make(
      "div",
      "list",
      make("div", "", ...LIST.map(({ about, rows }) => list(about, rows))),
    );
    // The wheel zooms everywhere else.
    all.addEventListener("wheel", (event) => {
      if (all.scrollHeight > all.clientHeight) event.stopPropagation();
    });
    const more = () => {
      const below = all.scrollHeight - all.scrollTop - all.clientHeight;
      all.classList.toggle("more", below > 1);
    };
    all.addEventListener("scroll", more);
    new ResizeObserver(more).observe(all);
    panel.append(deeds, all);
    // Before anybody else, as these keys may mean something else while it is closed.
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
  }

  #key(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (keys.wish(event) === "settings") this.#flap.open(!this.#flap.isOpen);
    else if (event.code === AGAIN && this.#flap.isOpen) this.#restart();
    else return;
    event.stopImmediatePropagation();
  }

  #restart(): void {
    this.#flap.open(false);
    this.#again();
  }
}

function list(about: string, rows: readonly Row[]): HTMLElement {
  const all = rows.map(({ parts, does }) => {
    const keys = parts.flatMap((part, i) => {
      if ("word" in part) return [i === 0 ? part.word : `, ${part.word}`];
      return [i === 0 ? "" : " ", "wish" in part ? hint(part.wish) : make("kbd", "", part.fixed)];
    });
    return make("div", "", make("dt", "", ...keys), make("dd", "", does));
  });
  return make("section", "", make("h2", "", about), make("dl", "", ...all));
}
