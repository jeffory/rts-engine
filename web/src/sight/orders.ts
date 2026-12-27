/** What the selected units can be told, as buttons with their keys. */

import { cardFor } from "../cards/subjects.ts";
import { type IconName, icon } from "../icons.ts";
import type { Wish } from "../keys.ts";
import type { UnitKind } from "../sim/module.ts";
import type { Load, Wait } from "../sim/throws.ts";
import { make, makeButton, press, write } from "./dom.ts";
import { hint } from "./key-hint.ts";

export type OrderName =
  | "move"
  | "attack"
  | "patrol"
  | "guard"
  | "stop"
  | "back"
  | "trench"
  | "structure"
  | "smoke"
  | "grenade"
  | "fire";

interface Order {
  name: OrderName;
  words: string;
  picture: IconName;
  /** Missing if it is given with the right mouse button. */
  key?: Wish;
  /** Who can do it, unless everybody can. */
  able?: (kind: UnitKind) => boolean;
}

/** What each does is said on its card, in `cards/order-card.ts`. */
export const ORDERS: readonly Order[] = [
  { name: "move", words: "Move", picture: "move" },
  { name: "attack", words: "Attack-move", picture: "attack", key: "attack" },
  { name: "patrol", words: "Patrol", picture: "patrol", key: "patrol" },
  { name: "guard", words: "Guard", picture: "guard", key: "guard" },
  { name: "stop", words: "Stop", picture: "stop", key: "stop" },
  { name: "back", words: "Fall back", picture: "back", key: "fallBack" },
  {
    name: "trench",
    words: "Dig a trench",
    picture: "spade",
    key: "trench",
    able: ({ digs }) => digs,
  },
  {
    name: "structure",
    words: "Build",
    picture: "hammer",
    key: "bunker",
    able: ({ can_build }) => can_build,
  },
  {
    name: "smoke",
    words: "Lay smoke",
    picture: "cloud",
    key: "smoke",
    able: ({ smoke }) => smoke,
  },
  // These two have one key and one place, as hardly anybody can do both. It is the
  // last one, because nobody else sees it. Its room stays, or the others would move.
  {
    name: "grenade",
    words: "Throw a grenade",
    picture: "grenade",
    key: "fire",
    able: ({ grenades }) => grenades !== null,
  },
  {
    name: "fire",
    words: "Fire at a place",
    picture: "shell",
    key: "fire",
    able: ({ fires_at_places }) => fires_at_places,
  },
];

/** Its picture fills up while they wait until they can do it again. */
class Refill {
  readonly element: HTMLElement;
  readonly #full: HTMLElement;
  readonly #words = make("b", "wait");
  #button: HTMLElement | undefined;

  constructor(picture: IconName) {
    this.#full = make("span", "full", icon(picture));
    this.element = make("span", "refill", icon(picture), this.#full, this.#words);
  }

  set button(button: HTMLElement) {
    this.#button = button;
  }

  show(waits: readonly Wait[]): void {
    const ready = waits.filter(({ left }) => left <= 0).length;
    const [next] = waits.toSorted((a, b) => a.left - b.left);
    const share = next && ready === 0 ? 1 - next.left / next.all : 1;
    this.#full.style.setProperty("--full", `${Math.round(100 * share)}%`);
    const some = waits.length > 1 ? `${ready}/${waits.length}` : "";
    write(this.#words, next && ready === 0 ? `${Math.ceil(next.left)} s` : some);
    this.#button?.classList.toggle("waits", next !== undefined && ready === 0);
  }
}

/**
 * What is in the last place of the row. If some fire at places, then it is that,
 * because whoever selects a gun together with others wants the gun.
 */
export function lastOf(kinds: readonly UnitKind[]): "grenade" | "fire" {
  if (kinds.some(({ fires_at_places }) => fires_at_places)) return "fire";
  return kinds.some(({ grenades }) => grenades !== null) ? "grenade" : "fire";
}

export class Orders {
  readonly element = make("div", "orders");
  readonly count = ORDERS.length - 1;
  readonly #buttons = new Map<OrderName, HTMLButtonElement>();
  readonly #refills: Readonly<Record<Load, Refill>> = {
    smoke: new Refill("cloud"),
    grenade: new Refill("grenade"),
  };
  /** The button that the mouse rests on. */
  pointed: OrderName | undefined;

  /** `other` is whether Shift is down, which only matters for some. */
  constructor(give: (order: OrderName, other: boolean) => void) {
    for (const { name, words, picture, key } of ORDERS) {
      const refill = name === "smoke" || name === "grenade" ? this.#refills[name] : undefined;
      const button = makeButton(
        "order",
        refill?.element ?? icon(picture),
        make("i", "stroke"),
        key ? hint(key) : make("kbd", "", icon("mouse")),
        make("span", "name", words),
      );
      button.addEventListener("click", ({ shiftKey }) => give(name, shiftKey));
      button.addEventListener("pointerenter", () => {
        this.pointed = name;
      });
      button.addEventListener("pointerleave", () => {
        this.pointed = undefined;
      });
      cardFor(button, () => ({ about: "order", order: name, able: !button.disabled }));
      if (refill) refill.button = button;
      this.#buttons.set(name, button);
      this.element.append(button);
    }
  }

  /** The button of the tool in use is lit. */
  set using(tool: OrderName | undefined) {
    for (const [name, button] of this.#buttons) if (name !== "stop") press(button, name === tool);
  }

  /** How long those who have any have to wait for the next. */
  wait(what: Load, waits: readonly Wait[]): void {
    this.#refills[what].show(waits);
  }

  /** Offers what any of these can do. */
  allow(kinds: readonly UnitKind[]): void {
    const last = lastOf(kinds);
    for (const { name, able } of ORDERS) {
      const button = this.#buttons.get(name);
      if (!button) continue;
      const allowed = !able || kinds.some(able);
      if (button.disabled === allowed) button.disabled = !allowed;
      if (name === "grenade" || name === "fire") button.hidden = name !== last;
      if (name === "fire") button.classList.toggle("away", !allowed);
    }
  }
}
