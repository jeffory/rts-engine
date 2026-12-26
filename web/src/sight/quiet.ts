/** When the list of groups shows in full, and when only its numbers are left. */

import { EDGE_PX } from "../input/camera-input.ts";
import type { Box } from "../input/pick-units.ts";

/** A mouse that moves no further than this rests. */
const STILL_PX = 6;
/** How long it has to rest on the numbers. */
const REST_MS = 120;
/** The same after a click there, which was for the ground. */
const REST_AFTER_CLICK_MS = 700;
/** The mouse may slip off the list for this long. */
const SLIP_MS = 250;
/** Around the numbers, and around the list. */
const AROUND_PX = 10;
/** How long it stays when it is opened by hand. */
const STAY_MS = 4000;
/** It never reaches further across the page, so a mouse beyond that is not on it. */
const WIDEST = 1 / 3;

export interface QuietList {
  /** Where the numbers are, or all of it while it is open. Nothing while it is empty. */
  box(open: boolean): Box | undefined;
  /** Whether the next click belongs to a tool. */
  busy(): boolean;
}

export class Quiet {
  /** Whether the keyboard has walked onto it. */
  walked = false;
  readonly #list: QuietList;
  #open = false;
  #mouse: { x: number; y: number } | undefined;
  #pressed = false;
  /** Where the mouse came to rest, and from when on that counts. */
  #rest = { x: 0, y: 0, since: 0 };
  /** Whether the mouse keeps it open, and when it was on it last. */
  #byMouse = false;
  #lastOn = 0;
  /** Closed by hand while the mouse is on it. */
  #barred = false;
  #until = 0;

  constructor(list: QuietList) {
    this.#list = list;
    const early = { capture: true, passive: true };
    addEventListener("pointermove", (event) => this.#move(event), early);
    addEventListener("pointerdown", () => this.#press(true), early);
    for (const type of ["pointerup", "pointercancel"] as const) {
      addEventListener(type, ({ buttons }) => this.#press(buttons !== 0), early);
    }
    const leave = () => {
      this.#mouse = undefined;
    };
    addEventListener("blur", leave);
    document.documentElement.addEventListener("pointerleave", leave);
  }

  /** Opens it for a few seconds, or closes it, whatever has opened it. */
  toggle(): void {
    this.#until = this.#open ? 0 : performance.now() + STAY_MS;
    this.#barred = this.#open;
    this.#byMouse = this.walked = false;
  }

  /** Whether it shows in full now. Call once per drawn frame. */
  frame(now: number): boolean {
    const on = this.#isOn();
    if (!on) this.#barred = false;
    if (on && this.#byMouse) this.#lastOn = now;
    else if (this.#byMouse) this.#byMouse = now - this.#lastOn <= SLIP_MS;
    else if (on && !this.#barred && !this.#pressed && (this.#open || this.#rests(now))) {
      this.#byMouse = true;
      this.#lastOn = now;
    }
    this.#open = this.#byMouse || this.walked || now < this.#until;
    return this.#open;
  }

  #rests(now: number): boolean {
    return now - this.#rest.since >= REST_MS && !this.#list.busy();
  }

  #isOn(): boolean {
    if (!this.#mouse) return false;
    const { x, y } = this.#mouse;
    // At the very edge the mouse moves the camera.
    if (x < EDGE_PX || x > innerWidth * WIDEST) return false;
    const box = this.#list.box(this.#open);
    if (!box) return false;
    const across = x >= box.left - AROUND_PX && x <= box.right + AROUND_PX;
    return across && y >= box.top - AROUND_PX && y <= box.bottom + AROUND_PX;
  }

  #move({ clientX: x, clientY: y, buttons }: PointerEvent): void {
    this.#mouse = { x, y };
    this.#pressed = buttons !== 0;
    if (Math.hypot(x - this.#rest.x, y - this.#rest.y) <= STILL_PX) return;
    this.#rest = { x, y, since: performance.now() };
  }

  #press(down: boolean): void {
    this.#pressed = down;
    if (down || this.#open) return;
    this.#rest.since = performance.now() + REST_AFTER_CLICK_MS - REST_MS;
  }
}
