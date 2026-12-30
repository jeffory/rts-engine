/** The sign beside the mouse: what a click there will do. */

import type { Deed } from "./deeds.ts";
import { type IconName, icon } from "./icons.ts";
import type { Spot } from "./input/right-button.ts";
import { keys } from "./keys.ts";
import { make, show } from "./sight/dom.ts";
import { type Firing, isAllowed } from "./sim/firing.ts";
import type { UnitKind } from "./sim/module.ts";
import type { Chance, Harm } from "./sim/outlook.ts";
import type { Load, ThrowPlan } from "./sim/throws.ts";
import { label, whyNoThrow, whyNot } from "./words.ts";
import { type Hint, put } from "./worksites.ts";

export interface Sign extends Hint {
  says: Deed["does"] | Load | "fall-back" | "no-way" | "hold-fire";
  /** How well they can hurt the enemy, and the picture for that. */
  harm?: Harm | undefined;
  effect?: IconName | undefined;
}

const PICTURES: Record<Deed["does"], IconName> = {
  move: "move",
  "attack-move": "advance",
  attack: "attack",
  raze: "attack",
  enter: "enter",
  pass: "enter",
  build: "hammer",
  repair: "hammer",
  dig: "spade",
  mend: "spade",
  fix: "hammer",
  patrol: "patrol",
  guard: "guard",
  "fire-at": "shell",
};
const WORDS: Partial<Record<Deed["does"], string>> = { enter: "Go in", raze: "Tear it down" };
const EFFECTS: Record<Harm, IconName> = { well: "pierces", little: "dents", nothing: "glances" };
const HARMS: Record<Harm, string> = { well: "", little: "Little effect", nothing: "No effect" };
const BEST: readonly Harm[] = ["well", "little", "nothing"];
const CATCHES = { walls: "Only up close", elsewhere: "Not from where they are" };
const CHARGES = { now: "Will charge", weak: "Too few to charge" };

/** For a click on an enemy, or on a building of his, with nobody who could fight. */
export const UNARMED: Sign = {
  says: "no-way",
  picture: "closed",
  words: "They have no weapons",
};

/**
 * `open` is whether they can get there. Weapons reach where nobody can walk.
 * `shoots` is how far the building shoots that they would tear down, in metres.
 */
export function signOf(
  deed: Deed,
  chance: Chance | undefined,
  open: boolean,
  shoots?: number,
): Sign {
  const { does } = deed;
  // No way has to lead there above it.
  if (does === "pass") {
    const words = deed.into
      ? "Down here, and out at the newest mouth"
      : "Through the tunnel to here";
    return { says: does, picture: PICTURES.pass, words };
  }
  if (does !== "attack" && does !== "raze" && !open) {
    return { says: "no-way", picture: "closed", words: "No way there" };
  }
  const sign = { says: does, picture: PICTURES[does] };
  if (does === "raze" && shoots) {
    return { ...sign, words: `${WORDS.raze}. It shoots up to ${shoots} m` };
  }
  if ("inVain" in deed && deed.inVain) return { ...sign, words: "No effect on its walls" };
  if ("leadsNowhere" in deed && deed.leadsNowhere) {
    return { ...sign, words: "It takes a second mouth to go through" };
  }
  if (does !== "attack" || !chance) {
    return { ...sign, words: WORDS[does] ?? "" };
  }
  const { harm, catch: about, charge } = chance;
  let words = HARMS[harm];
  if (about) words = CATCHES[about];
  else if (charge && harm !== "nothing") words = CHARGES[charge];
  return { ...sign, harm, effect: EFFECTS[harm], words };
}

/** What a click does while somebody to guard is being chosen, who is of this kind. */
export function guardSign(
  deed: Deed | undefined,
  kind: number | undefined,
  kinds: readonly Pick<UnitKind, "name">[],
  open: boolean,
): Sign {
  if (!deed) return { says: "no-way", picture: "guard", words: "Click on another unit of yours" };
  const name = kinds[kind ?? -1]?.name;
  const sign = signOf(deed, undefined, open);
  return open && name ? { ...sign, words: label(name, 1) } : sign;
}

/** What a click does that gives the order to fire at a place. The best of them counts. */
export function fireSign(
  firings: readonly Firing[],
  kinds: readonly Pick<UnitKind, "name">[],
): Sign {
  const picture = PICTURES["fire-at"];
  const [first] = firings;
  const able = firings.filter(isAllowed);
  if (first && able.length === 0) return { says: "no-way", picture, words: whyNot(first, kinds) };
  const held = able.find(({ verdict }) => verdict === "own-side");
  if (held) return { says: "hold-fire", picture: "stop", words: whyNot(held, kinds) };
  const sign = { says: "fire-at", picture } as const;
  const clear = able.find(({ verdict }) => verdict === "fires");
  if (!clear) return { ...sign, words: able[0] ? whyNot(able[0], kinds) : "" };
  const harm = BEST.find((harm) => able.some(({ walls }) => walls === harm));
  if (harm) return { ...sign, harm, effect: EFFECTS[harm], words: HARMS[harm] };
  const some = able.length < firings.length;
  return { ...sign, words: some ? `Only ${able.length} of ${firings.length}` : "" };
}

/** What a click does that throws something, or letting go of the button if that is `pressed`. */
export function throwSign(what: Load, plan: ThrowPlan, pressed: boolean): Sign {
  const picture = what === "smoke" ? "cloud" : "grenade";
  if (plan.ready !== "ready") return { says: "no-way", picture, words: whyNoThrow(what, plan) };
  const words = what === "grenade" ? "" : pressed ? "Let go" : "Drag to turn";
  return { says: what, picture, words };
}

/** What a click does that chooses where units fall back to. */
export function refugeSign(chosen: boolean): Sign {
  const edge = chosen ? `. Shift+${keys.sign("fallBack")}: to the edge again` : "";
  return { says: "fall-back", picture: "back", words: `Fall back to here${edge}` };
}

export class SignPost {
  readonly #element = make("div");
  /** What it shows now, and what it showed last. */
  shown: Sign | undefined;
  #drawn: Sign | undefined;
  #width = 0;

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
      this.#width = this.#element.offsetWidth;
    }
    // On the other side of the mouse where the page ends.
    const fits = mouse.x + 16 + this.#width <= innerWidth;
    put(this.#element, { x: mouse.x + (fits ? 16 : -10 - this.#width), y: mouse.y + 14 });
  }
}
