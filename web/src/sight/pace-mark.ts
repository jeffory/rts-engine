/** Says that a battle is paused, or that it goes faster or slower than usual. */

import { icon } from "../icons.ts";
import { explain, make, makeButton, name, show, write } from "./dom.ts";
import { hint } from "./key-hint.ts";

export interface PaceUse {
  slower(): void;
  faster(): void;
  /** Back to the usual speed. */
  normal(): void;
}

export class PaceMark {
  readonly #slower = makeButton("", "−");
  readonly #speed = makeButton("speed");
  readonly #faster = makeButton("", "+");
  /** The speed, for the corner. In a battle that one plays it shows only while it is not the usual one. */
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

  constructor(use: PaceUse) {
    name(this.#slower, "Slower");
    name(this.#faster, "Faster");
    explain(this.#slower, "Slower");
    explain(this.#faster, "Faster");
    explain(this.#speed, "Back to the usual speed");
    this.pause.setAttribute("role", "status");

    this.#slower.addEventListener("click", use.slower);
    this.#faster.addEventListener("click", use.faster);
    this.#speed.addEventListener("click", use.normal);
  }

  /** Whether it can go any slower or faster, and whether the speed shows `always`. */
  update(
    paused: boolean,
    speed: number,
    { slower, faster, always }: Record<"slower" | "faster" | "always", boolean>,
  ): void {
    show(this.pause, paused);
    show(this.speed, always || speed !== 1);
    write(this.#speed, `${speed === 0.5 ? "½" : speed}×`);
    allow(this.#slower, slower);
    allow(this.#faster, faster);
  }
}

function allow(button: HTMLButtonElement, on: boolean): void {
  if (button.disabled === on) button.disabled = !on;
}
