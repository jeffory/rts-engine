/** A mark in the corner that opens something below it. */

import { type IconName, icon } from "../icons.ts";
import { make, makeButton, name, show } from "./dom.ts";

export class Flap {
  readonly #button: HTMLButtonElement;
  readonly panel = make("div", "flap");
  readonly element: HTMLElement;
  #picture: IconName;

  constructor(label: string, picture: IconName, key: string) {
    this.#picture = picture;
    this.#button = makeButton("tool", icon(picture), make("kbd", "", key));
    name(this.#button, label);
    this.#button.title = label;
    this.#button.addEventListener("click", () => this.open(!this.isOpen));
    this.element = make("div", "", this.#button, this.panel);
    this.open(false);

    const outside = ({ target }: Event) => {
      if (!this.element.contains(target as Node)) this.open(false);
    };
    addEventListener("pointerdown", outside, { capture: true });
    // Before anybody else, as Escape does something else while it is closed.
    const close = (event: KeyboardEvent) => {
      if (!this.isOpen || (event.code !== "Escape" && event.code !== "Tab")) return;
      // Tab walks to what is in here, and does nothing with the units.
      if (event.code === "Escape") this.open(false);
      event.stopImmediatePropagation();
    };
    addEventListener("keydown", close, { capture: true });
  }

  get isOpen(): boolean {
    return !this.panel.hidden;
  }

  open(on: boolean): void {
    show(this.panel, on);
    this.#button.setAttribute("aria-expanded", String(on));
  }

  set picture(picture: IconName) {
    if (picture === this.#picture) return;
    this.#picture = picture;
    this.#button.firstElementChild?.replaceWith(icon(picture));
  }
}
