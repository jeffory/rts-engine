/**
 * Choosing where a structure goes: press where it should stand, drag towards
 * what it should face, and let go. The simulation says whether it fits.
 */

import type { Obstacle } from "../sim/obstacle.ts";

export interface SitePlan {
  x: number;
  z: number;
  /** A point in front of it. */
  towards: [x: number, z: number];
}

export interface SiteAnswer {
  fits: boolean;
  /** Height of the floor in metres. */
  floor: number;
  /** Someone is there. It fits all the same if they are going to leave. */
  obstacle: Obstacle | undefined;
}

/** `Chosen` is what is built there, and whoever does it. */
export interface BuildTarget<Chosen> {
  groundAt(x: number, y: number): { x: number; z: number } | undefined;
  /** The way the camera looks, in radians clockwise from north. */
  ahead(): number;
  /** What the player has chosen now. */
  chosen(): Chosen;
  preview(chosen: Chosen, site: SitePlan): Promise<SiteAnswer>;
  build(chosen: Chosen, site: SitePlan, queue: boolean): void;
  /** It does not fit there. */
  refused(chosen: Chosen): void;
}

/** Closer to the middle than this, the mouse says nothing about a direction. */
const TURNS_M = 1.5;

export class BuildTool<Chosen> {
  readonly #target: BuildTarget<Chosen>;
  readonly #view: HTMLElement;
  #active = false;
  #pressed = false;
  /** Goes up whenever the tool is taken up or put away. */
  #uses = 0;
  /** The last place was clicked, and there is no answer about it yet. */
  #placed = false;
  #site: SitePlan | undefined;
  #answer: SiteAnswer = { fits: false, floor: 0, obstacle: undefined };
  /** Whether the answer is about this site or an earlier one. */
  #answered = false;
  #asking = false;
  #stale = false;

  constructor(view: HTMLElement, target: BuildTarget<Chosen>) {
    this.#target = target;
    this.#view = view;
    // While in use, the tool has the left button to itself.
    const press = (event: PointerEvent) => {
      if (!this.#active || event.button !== 0) return;
      event.stopImmediatePropagation();
      if (this.#placed) return;
      this.#hover(event);
      if (!this.#site) return;
      view.setPointerCapture(event.pointerId);
      this.#pressed = true;
    };
    view.addEventListener("pointerdown", press, { capture: true });
    view.addEventListener("pointermove", (event) => {
      if (!this.#active) return;
      if (this.#pressed) this.#face(event);
      else this.#hover(event);
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button === 0 && this.#pressed) void this.#finish(event.shiftKey);
    });
    view.addEventListener("pointercancel", () => {
      this.#pressed = false;
    });
    view.addEventListener("pointerleave", () => {
      if (!this.#pressed) this.#site = undefined;
    });
  }

  get active(): boolean {
    return this.#active;
  }

  /** What to show, once the simulation has been asked about it. */
  get ghost(): (SitePlan & SiteAnswer & { heading: number }) | undefined {
    if (!this.#site || !this.#answered) return undefined;
    const { x, z, towards } = this.#site;
    const heading = Math.atan2(towards[0] - x, z - towards[1]);
    return { ...this.#site, ...this.#answer, heading };
  }

  start(): void {
    this.#active = true;
    this.#placed = false;
    this.#uses++;
    this.#view.classList.add("planning");
  }

  stop(): void {
    this.#active = this.#pressed = this.#answered = this.#placed = false;
    this.#uses++;
    this.#site = undefined;
    this.#view.classList.remove("planning");
  }

  #hover(event: PointerEvent): void {
    const at = this.#target.groundAt(event.clientX, event.clientY);
    if (!at) return;
    const ahead = this.#target.ahead();
    const towards: [number, number] = [at.x + 9 * Math.sin(ahead), at.z - 9 * Math.cos(ahead)];
    this.#site = { ...at, towards };
    void this.#look();
  }

  #face(event: PointerEvent): void {
    const at = this.#target.groundAt(event.clientX, event.clientY);
    if (!at || !this.#site) return;
    const { x, z } = this.#site;
    if (Math.hypot(at.x - x, at.z - z) < TURNS_M) return;
    this.#site = { x, z, towards: [at.x, at.z] };
    void this.#look();
  }

  /** Asks about the newest site. Those in between are skipped. */
  async #look(): Promise<void> {
    this.#stale = true;
    if (this.#asking) return;
    this.#asking = true;
    while (this.#stale && this.#site) {
      this.#stale = false;
      this.#answer = await this.#target.preview(this.#target.chosen(), this.#site);
      this.#answered = this.#active;
    }
    this.#asking = false;
  }

  /** Builds there, unless it does not fit. Then the tool stays in use. */
  async #finish(queue: boolean): Promise<void> {
    this.#pressed = false;
    const site = this.#site;
    if (!site) return;
    // Before the answer is there, the player may have put the tool away, taken up
    // another building or selected somebody else.
    const [chosen, use] = [this.#target.chosen(), this.#uses];
    this.#placed = !queue;
    const { fits } = await this.#target.preview(chosen, site);
    const still = use === this.#uses;
    if (still) this.#placed = false;
    if (!fits) {
      this.#target.refused(chosen);
      return;
    }
    // With Shift held, the next one can be placed right away.
    if (still && !queue) this.stop();
    this.#target.build(chosen, site, queue);
  }
}
