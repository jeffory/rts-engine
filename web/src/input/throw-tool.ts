/**
 * Choosing where to throw something with the left button. A row of smoke stands
 * across the way there, and whoever drags turns it. The simulation says who does
 * it, where it comes down and what keeps everybody from it.
 */

import type { ThrowPlan } from "../sim/throws.ts";
import { Again } from "./again.ts";
import { type FacingTarget, facing, type Ground } from "./facing.ts";
import type { Spot } from "./right-button.ts";

/** Asked again this often while the place at the mouse changes... */
const MOVING_MS = 50;
/** ...and this often while it does not, because units move and seconds go by. */
const RESTING_MS = 250;

/** Where it is to come down, and what a row is to stand across. */
export interface Screen {
  at: Ground;
  /** Without it, the way there from whoever throws it. */
  towards: Ground | undefined;
}

export interface ThrowTarget extends FacingTarget {
  /** Whether it makes a difference which way it stands. */
  readonly turns: boolean;
  groundAt(x: number, y: number): Ground | undefined;
  /** Those who may do it. */
  units(): number[];
  plan(units: number[], screen: Screen, queue: boolean): Promise<ThrowPlan | undefined>;
  throwAt(units: number[], screen: Screen, queue: boolean): void;
  /** Nobody can throw any there now. */
  refused(): void;
}

const spotOf = ({ clientX, clientY }: PointerEvent): Spot => ({ x: clientX, y: clientY });

export class ThrowTool {
  readonly #target: ThrowTarget;
  readonly #view: HTMLElement;
  #active = false;
  #mouse: Spot | undefined;
  #pressed: Ground | undefined;
  #shift = false;
  /** The last click, which may be the first of two. */
  readonly #clicked = new Again<true>();
  #screen: Screen | undefined;
  #answer: ThrowPlan | undefined;
  #asked: { about: string; when: number } | undefined;
  #asking = false;

  constructor(view: HTMLElement, target: ThrowTarget) {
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
      this.#mouse = spotOf(event);
      this.#pressed = target.groundAt(event.clientX, event.clientY);
    };
    view.addEventListener("pointerdown", press, { capture: true });
    view.addEventListener("pointermove", (event) => {
      this.#mouse = spotOf(event);
      this.#shift = event.shiftKey;
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button !== 0 || !this.#pressed) return;
      this.#mouse = spotOf(event);
      const screen = this.#screenNow();
      this.#pressed = undefined;
      this.#clicked.note(spotOf(event), event.timeStamp, true);
      if (screen) void this.#finish(screen, event.shiftKey);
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

  /** Whether the button is down, so that letting go is what gives the order. */
  get pressed(): boolean {
    return this.#pressed !== undefined;
  }

  /** What a click would do. Nothing until there is an answer about it. */
  get plan(): ThrowPlan | undefined {
    return this.#screen && this.#answer;
  }

  start(): void {
    this.#active = true;
    this.#clicked.forget();
    this.#view.classList.add("planning");
  }

  stop(): void {
    this.#active = false;
    this.#screen = this.#answer = this.#asked = this.#pressed = undefined;
    this.#view.classList.remove("planning");
  }

  /** Call once per drawn frame. The camera moves too, and not only the mouse. */
  frame(now: number): void {
    if (!this.#active) return;
    this.#screen = this.#screenNow();
    if (!this.#screen || this.#asking) return;
    const { at, towards } = this.#screen;
    const [units, queue] = [this.#target.units(), this.#shift];
    const places = [at.x, at.z, towards?.x ?? 0, towards?.z ?? 0].map((v) => v.toFixed(1));
    const about = [queue, ...places, ...units].join();
    const wait = this.#asked?.about === about ? RESTING_MS : MOVING_MS;
    if (this.#asked && now - this.#asked.when < wait) return;
    this.#asked = { about, when: now };
    void this.#ask(units, this.#screen, queue);
  }

  #screenNow(): Screen | undefined {
    const [mouse, pressed] = [this.#mouse, this.#target.turns ? this.#pressed : undefined];
    const at = pressed ?? (mouse && this.#target.groundAt(mouse.x, mouse.y));
    if (!at) return undefined;
    return { at, towards: pressed && mouse && facing(this.#target, pressed, mouse) };
  }

  async #ask(units: number[], screen: Screen, queue: boolean): Promise<void> {
    this.#asking = true;
    try {
      const plan = await this.#target.plan(units, screen, queue);
      if (this.#active) this.#answer = plan;
    } finally {
      this.#asking = false;
    }
  }

  /** Has it thrown, unless nobody can. Then the tool stays in use. */
  async #finish(screen: Screen, queue: boolean): Promise<void> {
    // Before the answer is there, the player may have put the tool away or
    // selected somebody else.
    const units = this.#target.units();
    const plan = await this.#target.plan(units, screen, queue);
    if (plan?.ready !== "ready") {
      this.#target.refused();
      return;
    }
    this.#target.throwAt(units, screen, queue);
    // With Shift held, the next one can be chosen right away.
    if (!queue && this.#active) this.stop();
  }
}
