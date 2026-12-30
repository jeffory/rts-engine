/** How both sides stand, for whoever only watches: right above the map, where players see their own supplies. */

import { drawing, HEXAGON, icon } from "../icons.ts";
import { explain, make, show, write } from "../sight/dom.ts";
import { amount, label } from "../words.ts";
import type { Stand } from "./stand.ts";

class Row {
  readonly #name = make("b", "side");
  readonly #points = make("span");
  readonly #supplies = make("span");
  readonly #income = make("span", "income");
  readonly #heads = make("span");
  readonly element = make(
    "div",
    "",
    this.#name,
    make("span", "points", drawing(`<path d="${HEXAGON}"/>`, "0 0 24 24", "icon"), this.#points),
    make("span", "supplies", icon("crate"), this.#supplies, this.#income),
    make("span", "heads", icon("soldier"), this.#heads),
  );

  update({ ours: { side, player }, ledger }: Stand): void {
    const name = label(side, 1);
    const points = ledger.points.filter(({ owner }) => owner === player).length;
    const { supplies, income, heads, mostHeads } = ledger;
    write(this.#name, name);
    write(this.#points, String(points));
    write(this.#supplies, amount(supplies));
    write(this.#income, `+${amount(income)}`);
    write(this.#heads, String(heads));
    explain(
      this.element,
      `${name}: ${points} of ${ledger.points.length} points, ${amount(supplies)} supplies ` +
        `and ${amount(income)} more a minute, ${heads} of at most ${mostHeads} in the army`,
    );
  }
}

export class Score {
  readonly element = make("section");
  readonly #rows = [new Row(), new Row()];

  constructor() {
    this.element.id = "score";
    this.element.hidden = true;
    this.element.setAttribute("aria-label", "Both sides");
    this.element.append(...this.#rows.map(({ element }) => element));
  }

  /** Nobody is shown while there is a player, who may not know the figures of the others. */
  update(stands: readonly Stand[]): void {
    show(this.element, stands.length > 0);
    this.#rows.forEach((row, i) => {
      const stand = stands[i];
      if (stand) row.update(stand);
    });
  }
}
