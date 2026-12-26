/** The mark at the upper right: what can be done with the battle, and the list of all keys. */

import { make, makeButton } from "./dom.ts";
import { Flap } from "./flap.ts";
import { KEYS } from "./keys.ts";

const OPEN = "KeyK";
export const AGAIN = "KeyR";

export class Menu {
  readonly #flap = new Flap("Menu and keys", "menu", "K");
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
    panel.append(deeds, make("div", "list", ...KEYS.map(({ about, keys }) => list(about, keys))));
    // Before anybody else, as these keys may mean something else while it is closed.
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
  }

  #key(event: KeyboardEvent): void {
    const { target } = event;
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (event.code === OPEN) this.#flap.open(!this.#flap.isOpen);
    else if (event.code === AGAIN && this.#flap.isOpen) this.#restart();
    else return;
    event.stopImmediatePropagation();
  }

  #restart(): void {
    this.#flap.open(false);
    this.#again();
  }
}

function list(about: string, keys: readonly [keys: string, does: string][]): HTMLElement {
  const rows = make("dl");
  for (const [key, does] of keys) {
    rows.append(make("div", "", make("dt", "", make("kbd", "", key)), make("dd", "", does)));
  }
  return make("section", "", make("h2", "", about), rows);
}
