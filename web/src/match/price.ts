/** What something costs, and beside it how long it takes or when it can be paid. */

import { icon } from "../icons.ts";
import { make, write } from "../sight/dom.ts";
import { amount } from "../words.ts";

export class Price {
  readonly element: HTMLElement;
  readonly #sum = make("b", "price");
  readonly #beside = make("span", "takes");

  constructor() {
    this.element = make("span", "costs", icon("crate"), this.#sum, this.#beside);
  }

  update(price: number, beside: string): void {
    write(this.#sum, amount(price));
    write(this.#beside, beside);
  }
}
