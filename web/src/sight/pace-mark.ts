/** Says that a battle is paused, or that it goes faster or slower than usual. */

import { icon } from "../icons.ts";
import { explain, make, makeButton, name, show, write } from "./dom.ts";
import { hint } from "./key-hint.ts";

export interface PaceUse {
  pause(): void;
  slower(): void;
  faster(): void;
  /** Back to the usual speed. */
  normal(): void;
}

export class PaceMark {
  readonly #slower = makeButton("", "−");
  readonly #speed = makeButton("speed");
  readonly #faster = makeButton("", "+");
  /** The speed, for the corner. It shows only while it is not the usual one. */
  readonly speed = make("div", "pace", this.#slower, this.#speed, this.#faster);
  /**
   * For the middle of the page. There is nothing to click in it, because orders
   * are given on the field below.
   */
  readonly pause = make(
    "p",
    "paused",
    icon("pause"),
    make("strong", "", "Paused"),
    make("span", "", hint("pause"), " goes on"),
  );
  /** For the menu. */
  readonly buttons: readonly HTMLButtonElement[];
  readonly #menu: { pause: HTMLElement; slower: HTMLButtonElement; faster: HTMLButtonElement };

  constructor(use: PaceUse) {
    name(this.#slower, "Slower");
    name(this.#faster, "Faster");
    explain(this.#slower, "Slower");
    explain(this.#faster, "Faster");
    explain(this.#speed, "Back to the usual speed");
    this.pause.setAttribute("role", "status");

    const says = make("span", "", "Pause");
    const pause = makeButton("", says, hint("pause"));
    const slower = makeButton("", "Slower", hint("slower"));
    const faster = makeButton("", "Faster", hint("faster"));
    this.#menu = { pause: says, slower, faster };
    this.buttons = [pause, slower, faster];

    pause.addEventListener("click", use.pause);
    for (const button of [this.#slower, slower]) button.addEventListener("click", use.slower);
    for (const button of [this.#faster, faster]) button.addEventListener("click", use.faster);
    this.#speed.addEventListener("click", use.normal);
  }

  /** The last two say whether it can go any slower or faster. */
  update(paused: boolean, speed: number, slower: boolean, faster: boolean): void {
    show(this.pause, paused);
    show(this.speed, speed !== 1);
    write(this.#speed, `${speed === 0.5 ? "½" : speed}×`);
    write(this.#menu.pause, paused ? "Go on" : "Pause");
    for (const button of [this.#slower, this.#menu.slower]) allow(button, slower);
    for (const button of [this.#faster, this.#menu.faster]) allow(button, faster);
  }
}

function allow(button: HTMLButtonElement, on: boolean): void {
  if (button.disabled === on) button.disabled = !on;
}
