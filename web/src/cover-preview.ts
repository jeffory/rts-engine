/**
 * Shows what cover the selected soldiers would find at the cursor, and where
 * everyone would stand if they were told which way to look.
 */

import { type Ground, headingTo } from "./input/facing.ts";
import type { View } from "./render/view.ts";
import type { SimClient } from "./sim/client.ts";
import { decodePlaces, type Place } from "./sim/tactics.ts";

/** Asked again this often while the cursor moves... */
const MOVING_MS = 60;
/** ...and this often while it rests, because the battle goes on. */
const RESTING_MS = 400;

/** Turned by more than this, in radians, it is another direction. */
const TURNED = 0.01;

/** Where units might be sent, as in an order to move. */
export interface Destination {
  at: Ground;
  towards?: Ground | undefined;
  queue?: boolean;
}

/** A point on the ground the way the simulation wants it. */
export function centimetres({ x, z }: Ground): [number, number] {
  return [Math.round(x * 100), Math.round(z * 100)];
}

export class CoverPreview {
  readonly #view: View;
  readonly #sim: SimClient;
  readonly #player: number;
  #asked = { x: 0, z: 0, heading: 0, key: "", at: 0 };
  #asking = false;
  places: readonly Place[] = [];
  /** Where the mouse was when the simulation was asked for these, and what way it drew. */
  at: Ground | undefined;
  heading: number | undefined;

  constructor(view: View, sim: SimClient, player: number) {
    this.#view = view;
    this.#sim = sim;
    this.#player = player;
  }

  /** Call once per drawn frame, without a destination if there is nothing to show. */
  frame(now: number, units: number[], to: Destination | undefined): void {
    if (!to || units.length === 0) {
      if (this.places.length > 0) this.#show([], undefined);
      this.#asked.key = "";
      return;
    }
    const { at, towards, queue = false } = to;
    const heading = towards && headingTo(at, towards);
    const key = [towards !== undefined, queue, ...units].join();
    const before = this.#asked;
    const still =
      key === before.key &&
      Math.hypot(at.x - before.x, at.z - before.z) < 0.05 &&
      Math.abs((heading ?? 0) - before.heading) < TURNED;
    if (this.#asking || now - before.at < (still ? RESTING_MS : MOVING_MS)) return;
    this.#asked = { x: at.x, z: at.z, heading: heading ?? 0, key, at: now };
    void this.#ask(units, to, key, heading);
  }

  async #ask(units: number[], to: Destination, key: string, heading?: number): Promise<void> {
    this.#asking = true;
    const { at, towards, queue = false } = to;
    const way = towards && { towards_cm: centimetres(towards) };
    try {
      const places = { player: this.#player, units, to_cm: centimetres(at), ...way, queue };
      const answer = decodePlaces(await this.#sim.call("query", { places }));
      // The cursor may have left, or something else been selected, meanwhile.
      if (this.#asked.key === key) this.#show(answer, at, heading);
    } finally {
      this.#asking = false;
    }
  }

  #show(places: readonly Place[], at: Ground | undefined, heading?: number): void {
    [this.places, this.at, this.heading] = [places, at, heading];
    this.#view.commands.showCover(places, heading);
  }
}
