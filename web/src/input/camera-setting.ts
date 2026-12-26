/** How the player wants the camera to move. The browser remembers it. */

import { keep, recall, type Shelf } from "../kept.ts";

const KEPT = "camera";
/** In percent of the usual speed. */
export const SPEEDS = { least: 40, usual: 100, most: 200 } as const;

export class CameraSetting {
  readonly #shelf: Shelf;
  #speed: number = SPEEDS.usual;
  #edges = true;

  constructor(from: Shelf) {
    this.#shelf = from;
    const kept = recall(from, KEPT);
    const [speed, edges] = [kept.get("speed"), kept.get("edges")];
    if (typeof speed === "number") this.#speed = within(speed);
    if (typeof edges === "boolean") this.#edges = edges;
  }

  /** In percent. */
  get speed(): number {
    return this.#speed;
  }

  /** Whether the edges of the screen move it. */
  get edges(): boolean {
    return this.#edges;
  }

  change({ speed = this.#speed, edges = this.#edges }: { speed?: number; edges?: boolean }): void {
    [this.#speed, this.#edges] = [within(speed), edges];
    keep(this.#shelf, KEPT, { speed: this.#speed, edges });
  }
}

const within = (speed: number) => Math.min(SPEEDS.most, Math.max(SPEEDS.least, speed));
