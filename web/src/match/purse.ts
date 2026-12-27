/** What the player has to spend, what that grows by, and how many people there can be. */

import { icon } from "../icons.ts";
import { make, measure, show, write } from "../sight/dom.ts";
import type { Stand } from "./stand.ts";

export class Purse {
  readonly element = make("section");
  readonly #supplies = make("b", "supplies");
  readonly #income = make("span", "income");
  readonly #heads = make("b");
  readonly #most = make("span");
  readonly #full = make("i");

  constructor() {
    this.element.id = "purse";
    this.element.hidden = true;
    this.element.setAttribute("aria-label", "Supplies");
    const people = make("p", "heads", icon("soldier"), this.#heads, this.#most);
    this.element.append(
      icon("crate"),
      this.#supplies,
      make("div", "people", people, make("div", "share", this.#full)),
      this.#income,
    );
  }

  update(stand: Stand | undefined): void {
    show(this.element, stand !== undefined);
    if (!stand) return;
    const { supplies, income, heads, coming, mostHeads } = stand.ledger;
    write(this.#supplies, String(supplies));
    write(this.#income, `+${income} a minute`);
    write(this.#heads, String(heads + coming));
    write(this.#most, `/${mostHeads}`);
    const share = Math.min(100, Math.round((100 * (heads + coming)) / Math.max(1, mostHeads)));
    measure(this.#full, share);
    this.element.classList.toggle("full", share >= 98);
  }
}
