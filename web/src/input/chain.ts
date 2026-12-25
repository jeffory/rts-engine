/** A line made click by click. Between clicks its end follows the mouse. */

export type Point = [x: number, z: number];

/** Shorter pieces are clicks that were not meant to add anything. */
const LEAST_M = 0.5;

const apart = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class Chain {
  readonly #corners: Point[] = [];
  /** Where the mouse is, if it is over the ground. */
  #loose: Point | undefined;

  /** The corners that have been clicked. */
  get placed(): readonly Point[] {
    return this.#corners;
  }

  /** With the piece that the next click would add. */
  get line(): Point[] {
    const grows = this.#corners.length > 0 && this.#loose && this.#adds(this.#loose);
    return grows && this.#loose ? [...this.#corners, this.#loose] : [...this.#corners];
  }

  /** What there is to dig now. While there is only a start, that is up to the mouse. */
  get sure(): Point[] {
    return this.pieces > 0 ? [...this.#corners] : this.line;
  }

  get pieces(): number {
    return Math.max(0, this.#corners.length - 1);
  }

  move(to: Point | undefined): void {
    this.#loose = to;
  }

  place(at: Point): void {
    if (this.#adds(at)) this.#corners.push(at);
  }

  /** Takes the last piece back. Returns false if there is only one. */
  back(): boolean {
    if (this.pieces < 2) return false;
    this.#corners.pop();
    return true;
  }

  #adds(at: Point): boolean {
    const last = this.#corners.at(-1);
    return !last || apart(at, last) >= LEAST_M;
  }
}
