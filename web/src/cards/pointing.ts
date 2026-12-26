/**
 * When a card opens and closes. A card is for whatever the mouse rests on or the
 * keyboard has gone to, and never for what is only passed on the way to a click.
 */

/** A mouse has to rest for this long. */
export const REST_MS = 400;
/** One that moves no further than this rests. */
const STILL_PX = 6;
/** From one portrait to the next it may be on neither for this long. */
const SLIP_MS = 140;
/** After a click it has to go this far before anything opens again. */
const AWAY_PX = 40;

export interface Point {
  x: number;
  y: number;
}

const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** `T` is what there can be cards for. All times are by the clock of the page. */
export class Pointing<T> {
  #mouse: Point | undefined;
  /** Where the mouse rests, or where the keyboard is, and since when. */
  #rest: Point = { x: Number.NEGATIVE_INFINITY, y: 0 };
  #since = 0;
  #focus: T | undefined;
  /** Whether the keyboard was used last. */
  #byKeyboard = false;
  #pressed = false;
  #held = false;
  /** Where the last click was, until the mouse has gone away from there. */
  #clicked: Point | undefined;
  /** What has the focus is known by now. */
  #dismissed = false;
  #open: T | undefined;
  #leftAt = Number.NEGATIVE_INFINITY;

  move(to: Point, buttons: number, now: number): void {
    this.#mouse = to;
    this.#pressed = buttons !== 0;
    if (this.#clicked && far(to, this.#clicked) > AWAY_PX) this.#clicked = undefined;
    if (far(to, this.#rest) <= STILL_PX) return;
    this.#rest = to;
    this.#since = now;
    this.#byKeyboard = false;
  }

  press(at: Point): void {
    this.#clicked = at;
    this.#pressed = true;
  }

  letGo(now: number): void {
    this.#pressed = false;
    this.#since = now;
  }

  /** The mouse has left the window. */
  leave(): void {
    this.#mouse = undefined;
  }

  /** The key that opens a card at once goes down or up. */
  hold(on: boolean): void {
    // It stays only if the mouse has rested there anyway.
    if (this.#held && !on) this.#open = undefined;
    this.#held = on;
  }

  /** Whoever presses any other key looks at the battle again. */
  key(): void {
    this.#clicked = this.#mouse;
    this.#dismissed = true;
  }

  focus(on: T | undefined, now: number): void {
    this.#focus = on;
    if (!on) return;
    this.#byKeyboard = true;
    this.#dismissed = false;
    this.#since = now;
  }

  /** What there should be a card for now. `find` looks what is at a point. */
  at(now: number, find: (at: Point) => T | undefined): T | undefined {
    const below = this.#byKeyboard ? this.#focus : this.#mouse && find(this.#mouse);
    const found = this.#pressed ? undefined : below;
    const unwanted = this.#byKeyboard ? this.#dismissed : this.#clicked !== undefined;
    if (found && this.#held) this.#open = found;
    else if (this.#pressed || unwanted) this.#open = undefined;
    else if (found) {
      // One that is open goes along to the neighbour at once.
      if (this.#open || now - this.#since >= REST_MS) this.#open = found;
    } else if (now - this.#leftAt > SLIP_MS) this.#open = undefined;
    if (found) this.#leftAt = now;
    return this.#open;
  }
}
