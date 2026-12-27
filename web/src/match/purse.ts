/** What the player has to spend, what that grows by, and how many people there can be. */

import { icon } from "../icons.ts";
import { make, measure, show, write } from "../sight/dom.ts";
import { mark } from "../sight/pictures.ts";
import type { UnitKind } from "../sim/module.ts";
import type { Stand } from "./stand.ts";

export class Purse {
  readonly element = make("section");
  readonly #supplies = make("b", "supplies");
  readonly #income = make("span", "income");
  readonly #heads = make("b");
  readonly #most = make("span");
  readonly #full = make("i");
  readonly #people = make("p", "heads");
  /** Of which kind the picture beside their number is. */
  #kind: string | undefined;

  constructor() {
    this.element.id = "purse";
    this.element.hidden = true;
    this.element.setAttribute("aria-label", "Supplies");
    this.element.append(
      icon("crate"),
      this.#supplies,
      make("div", "people", this.#people, make("div", "share", this.#full)),
      this.#income,
    );
  }

  /** `kinds` are those that the player can have. */
  update(stand: Stand | undefined, kinds: readonly UnitKind[]): void {
    show(this.element, stand !== undefined);
    if (!stand) return;
    // A soldier stands for all who fight like one, or else the first kind that fights.
    const fights = kinds.filter(({ weapons }) => weapons.length > 0);
    const kind = fights.some(({ uses_cover }) => uses_cover) ? "" : (fights[0]?.name ?? "");
    if (kind !== this.#kind) {
      this.#kind = kind;
      const picture = kind ? mark(kind) : icon("soldier");
      this.#people.replaceChildren(picture, this.#heads, this.#most);
    }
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
