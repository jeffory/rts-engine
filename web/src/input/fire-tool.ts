/**
 * Choosing a place to fire at with the left button. The simulation says what
 * would come of it, for each unit that could do it.
 */

import { type Firing, isAllowed } from "../sim/firing.ts";
import { Again } from "./again.ts";
import type { Ground } from "./facing.ts";
import type { Spot } from "./right-button.ts";

/** Asked again this often while the place at the mouse changes... */
const MOVING_MS = 60;
/** ...and this often while it does not, because somebody may walk into it. */
const RESTING_MS = 300;

const spotOf = ({ clientX, clientY }: PointerEvent): Spot => ({ x: clientX, y: clientY });

export interface FireTarget {
  /** What a click there would be about. */
  placeAt(x: number, y: number): Ground | undefined;
  /** Those who are to fire. */
  units(): number[];
  preview(units: number[], at: Ground, queue: boolean): Promise<Firing[]>;
  fire(units: number[], at: Ground, queue: boolean): void;
  /** Nobody can fire there. */
  refused(): void;
}

/** What is known about the place at the mouse. */
export interface Aim {
  at: Ground;
  /** Empty until there is an answer. */
  firings: readonly Firing[];
}

export class FireTool {
  readonly #target: FireTarget;
  readonly #view: HTMLElement;
  #active = false;
  #mouse: Spot | undefined;
  #pressed: Ground | undefined;
  /** The last click, which may be the first of two. */
  readonly #clicked = new Again<true>();
  #shift = false;
  #at: Ground | undefined;
  /** The last answer, and what it is about. */
  #answer: { at: Ground; firings: readonly Firing[] } | undefined;
  #asked: { at: Ground; about: string; when: number } | undefined;
  #asking = false;

  constructor(view: HTMLElement, target: FireTarget) {
    this.#target = target;
    this.#view = view;
    // While in use, the tool has the left button to itself.
    const press = (event: PointerEvent) => {
      if (event.button !== 0) return;
      // The second of two clicks still belongs to the order. By then the tool
      // may be put away, and the click would select somebody.
      const again = this.#clicked.of(spotOf(event), event.timeStamp);
      if (!this.#active && !again) return;
      event.stopImmediatePropagation();
      if (again) return;
      view.setPointerCapture(event.pointerId);
      this.#pressed = target.placeAt(event.clientX, event.clientY);
    };
    view.addEventListener("pointerdown", press, { capture: true });
    view.addEventListener("pointermove", (event) => {
      this.#mouse = spotOf(event);
      this.#shift = event.shiftKey;
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button !== 0 || !this.#pressed) return;
      this.#clicked.note(spotOf(event), event.timeStamp, true);
      void this.#finish(this.#pressed, event.shiftKey);
    });
    view.addEventListener("pointercancel", () => {
      this.#pressed = undefined;
    });
    view.addEventListener("pointerleave", () => {
      this.#mouse = undefined;
    });
    for (const type of ["keydown", "keyup"] as const) {
      addEventListener(type, ({ shiftKey }) => {
        this.#shift = shiftKey;
      });
    }
  }

  get active(): boolean {
    return this.#active;
  }

  /** The place at the mouse. Until there is an answer about it, the last one goes along. */
  get aim(): Aim | undefined {
    const [at, answer] = [this.#at, this.#answer];
    if (!at) return undefined;
    if (!answer) return { at, firings: [] };
    const [dx, dz] = [at.x - answer.at.x, at.z - answer.at.z];
    const moved = answer.firings.map((firing) => ({
      ...firing,
      at: { x: firing.at.x + dx, z: firing.at.z + dz },
    }));
    return { at, firings: moved };
  }

  start(): void {
    this.#active = true;
    this.#clicked.forget();
    this.#view.classList.add("planning");
  }

  stop(): void {
    this.#active = false;
    this.#at = this.#answer = this.#asked = this.#pressed = undefined;
    this.#view.classList.remove("planning");
  }

  /** Call once per drawn frame. The camera moves too, and not only the mouse. */
  frame(now: number): void {
    if (!this.#active) return;
    this.#at = this.#pressed ?? (this.#mouse && this.#target.placeAt(this.#mouse.x, this.#mouse.y));
    if (!this.#at || this.#asking) return;
    const [at, queue, before, units] = [this.#at, this.#shift, this.#asked, this.#target.units()];
    const about = [queue, ...units].join();
    const still =
      before?.about === about && Math.hypot(at.x - before.at.x, at.z - before.at.z) < 0.05;
    if (before && now - before.when < (still ? RESTING_MS : MOVING_MS)) return;
    this.#asked = { at, about, when: now };
    void this.#ask(units, at, queue);
  }

  async #ask(units: number[], at: Ground, queue: boolean): Promise<void> {
    this.#asking = true;
    try {
      const firings = await this.#target.preview(units, at, queue);
      if (this.#active) this.#answer = { at, firings };
    } finally {
      this.#asking = false;
    }
  }

  /** Fires there, unless nobody can. Then the tool stays in use. */
  async #finish(at: Ground, queue: boolean): Promise<void> {
    this.#pressed = undefined;
    // Before the answer is there, the player may have put the tool away or
    // selected somebody else.
    const units = this.#target.units();
    const firings = await this.#target.preview(units, at, queue);
    if (!firings.some(isAllowed)) {
      this.#target.refused();
      return;
    }
    this.#target.fire(units, at, queue);
    // With Shift held, the next one can be chosen right away.
    if (!queue && this.#active) this.stop();
  }
}
