/** What the page answers to the player with. */

import type { AlertKind } from "../alerts/lookout.ts";
import type { Action } from "../sim/module.ts";
import type { PageSound } from "./catalogue.ts";

/** A call on the radio for most of them. A buzz or the horn says that it is serious. */
export const ALERT_SOUNDS: Readonly<Record<AlertKind, PageSound>> = {
  attack: "ui-order",
  help: "ui-placed",
  work: "ui-finished",
  better: "ui-finished",
  lost: "ui-refused",
  bunker: "ui-refused",
  fallen: "ui-refused",
  post: "ui-wave",
};

export class PageCues {
  readonly #say: (sound: PageSound) => void;
  #selected = new Set<number>();

  constructor(say: (sound: PageSound) => void) {
    this.#say = say;
  }

  /** For a new battle. */
  clear(): void {
    this.#selected.clear();
  }

  /** Who is selected now. Those who are gone are dead or were let go: no sound. */
  selected(units: readonly number[]): void {
    if (units.some((unit) => !this.#selected.has(unit))) this.#say("ui-select");
    this.#selected = new Set(units);
  }

  ordered(action: Action): void {
    this.#say("dig" in action || "build" in action ? "ui-placed" : "ui-order");
  }
}
