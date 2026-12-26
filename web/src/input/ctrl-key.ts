/**
 * Ctrl on its own: when it was only tapped, and whether it is down. With another
 * key, a click or the wheel it belongs to the browser or to an order.
 */

import { keys } from "../keys.ts";

/** Whoever holds it for longer wants something else. */
const TAP_MS = 500;

export class CtrlKey {
  /** Told when it went down and up again with nothing between. */
  tapped: () => void = () => {};
  /** When it went down, if nothing has happened since. */
  #since: number | undefined;
  #held = false;

  constructor() {
    const early = { capture: true, passive: true };
    const spoil = () => {
      this.#since = undefined;
    };
    addEventListener("keydown", (event) => this.#down(event), { capture: true });
    addEventListener("keyup", (event) => this.#up(event), early);
    addEventListener("pointerdown", spoil, early);
    addEventListener("wheel", spoil, early);
    // Nobody is told that it was let go while the browser asks something.
    const look = ({ ctrlKey }: PointerEvent) => {
      this.#held = ctrlKey;
    };
    addEventListener("pointermove", look, early);
    addEventListener("blur", () => {
      spoil();
      this.#held = false;
    });
  }

  get held(): boolean {
    return this.#held;
  }

  #down(event: KeyboardEvent): void {
    const { ctrlKey, shiftKey, altKey, metaKey, repeat } = event;
    const own = keys.released(event) === "groups";
    this.#held = ctrlKey || own;
    // One that is held goes on repeating, such as the one for the camera. Firefox
    // would take that for a shortcut: with D it adds a bookmark.
    if (repeat) {
      if (this.#since !== undefined && !own) event.preventDefault();
      return;
    }
    const alone = own && !shiftKey && !altKey && !metaKey;
    this.#since = alone ? performance.now() : undefined;
  }

  #up(event: KeyboardEvent): void {
    const own = keys.released(event) === "groups";
    this.#held = event.ctrlKey && !own;
    if (!own) return;
    const tap = this.#since !== undefined && performance.now() - this.#since <= TAP_MS;
    this.#since = undefined;
    if (tap && !keys.resting) this.tapped();
  }
}
