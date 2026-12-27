/** Choosing a place on the ground with one click of the left button. */

import { Again } from "./again.ts";
import type { Ground } from "./facing.ts";
import type { Spot } from "./right-button.ts";

const spotOf = ({ clientX, clientY }: PointerEvent): Spot => ({ x: clientX, y: clientY });

export interface PlaceTarget {
  groundAt(x: number, y: number): Ground | undefined;
  choose(at: Ground): void;
}

export class PlaceTool {
  readonly #target: PlaceTarget;
  readonly #view: HTMLElement;
  #active = false;
  #mouse: Spot | undefined;
  #at: Ground | undefined;
  /** The last click, which may be the first of two. */
  readonly #clicked = new Again<true>();

  constructor(view: HTMLElement, target: PlaceTarget) {
    this.#target = target;
    this.#view = view;
    // While in use, the tool has the left button to itself.
    const press = (event: PointerEvent) => {
      if (event.button !== 0) return;
      // The tool is put away by then, and the second click would select somebody.
      const again = this.#clicked.of(spotOf(event), event.timeStamp);
      if (!this.#active && !again) return;
      event.stopImmediatePropagation();
      if (again) return;
      const at = target.groundAt(event.clientX, event.clientY);
      if (!at) return;
      this.#clicked.note(spotOf(event), event.timeStamp, true);
      this.stop();
      target.choose(at);
    };
    view.addEventListener("pointerdown", press, { capture: true });
    view.addEventListener("pointermove", (event) => {
      this.#mouse = spotOf(event);
    });
    view.addEventListener("pointerleave", () => {
      this.#mouse = undefined;
    });
  }

  get active(): boolean {
    return this.#active;
  }

  /** The place at the mouse. */
  get at(): Ground | undefined {
    return this.#at;
  }

  start(): void {
    this.#active = true;
    this.#clicked.forget();
    this.#view.classList.add("planning");
  }

  stop(): void {
    this.#active = false;
    this.#at = undefined;
    this.#view.classList.remove("planning");
  }

  /** Call once per drawn frame. The camera moves too, and not only the mouse. */
  frame(): void {
    const mouse = this.#active ? this.#mouse : undefined;
    this.#at = mouse && this.#target.groundAt(mouse.x, mouse.y);
  }
}
