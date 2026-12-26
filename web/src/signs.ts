/** The sign beside the mouse: what a click there will do. */

import type { Deed } from "./deeds.ts";
import { type IconName, icon } from "./icons.ts";
import type { Spot } from "./input/right-button.ts";
import { make, show } from "./sight/dom.ts";
import type { Chance, Harm } from "./sim/outlook.ts";
import { type Hint, put } from "./worksites.ts";

export interface Sign extends Hint {
  says: Deed["does"] | "no-way";
  /** How well they can hurt the enemy, and the picture for that. */
  harm?: Harm | undefined;
  effect?: IconName | undefined;
}

const PICTURES: Record<Deed["does"], IconName> = {
  move: "move",
  "attack-move": "advance",
  attack: "attack",
  enter: "enter",
  build: "hammer",
  repair: "hammer",
  dig: "spade",
  mend: "spade",
};
const EFFECTS: Record<Harm, IconName> = { well: "pierces", little: "dents", nothing: "glances" };
const HARMS: Record<Harm, string> = { well: "", little: "Little effect", nothing: "No effect" };
const CATCHES = { walls: "Only up close", elsewhere: "Not from where they are" };

/** `open` is whether they can get there. Weapons reach where nobody can walk. */
export function signOf({ does }: Deed, chance: Chance | undefined, open: boolean): Sign {
  if (does !== "attack" && !open) {
    return { says: "no-way", picture: "closed", words: "No way there" };
  }
  const sign = { says: does, picture: PICTURES[does] };
  if (does !== "attack" || !chance) {
    return { ...sign, words: does === "enter" ? "Go in" : "" };
  }
  const { harm, catch: about } = chance;
  return { ...sign, harm, effect: EFFECTS[harm], words: about ? CATCHES[about] : HARMS[harm] };
}

export class SignPost {
  readonly #element = make("div");
  /** What it shows now, and what it showed last. */
  shown: Sign | undefined;
  #drawn: Sign | undefined;

  constructor() {
    this.#element.id = "sign";
    this.#element.hidden = true;
    document.body.append(this.#element);
  }

  /** Call once per drawn frame, without a sign if a click does nothing. */
  frame(sign: Sign | undefined, mouse: Spot | undefined): void {
    const said = mouse && sign;
    show(this.#element, said !== undefined);
    this.shown = said;
    if (!said) return;
    const [now, before] = [said, this.#drawn];
    if (now.says !== before?.says || now.harm !== before.harm || now.words !== before.words) {
      this.#drawn = now;
      const { says, picture, effect, words, harm = "" } = now;
      Object.assign(this.#element.dataset, { says, harm });
      const parts = effect ? [icon(picture), icon(effect)] : [icon(picture)];
      this.#element.replaceChildren(...parts, ...(words ? [words] : []));
    }
    put(this.#element, { x: mouse.x + 16, y: mouse.y + 14 });
  }
}
