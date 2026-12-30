/** What the selected units can be told, as buttons with their keys. */

import { cardFor } from "../cards/subjects.ts";
import { type IconName, icon } from "../icons.ts";
import type { Wish } from "../keys.ts";
import type { UnitKind } from "../sim/module.ts";
import type { Load, Wait } from "../sim/throws.ts";
import { label } from "../words.ts";
import { make, makeButton, press, show, write } from "./dom.ts";
import { hint } from "./key-hint.ts";
import { mark } from "./pictures.ts";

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

/** Whoever has no weapon goes along with the others, but is not sent to fight. */
const fights = ({ weapons }: UnitKind): boolean => weapons.length > 0;

/** What each does is said on its card, in `cards/order-card.ts`. */
export const ORDERS: readonly Order[] = [
  { name: "move", words: "Move", picture: "move" },
  { name: "attack", words: "Attack-move", picture: "attack", key: "attack", able: fights },
  { name: "patrol", words: "Patrol", picture: "patrol", key: "patrol", able: fights },
  { name: "guard", words: "Guard", picture: "guard", key: "guard", able: fights },
  { name: "stop", words: "Stop", picture: "stop", key: "stop" },
  {
    name: "back",
    words: "Fall back",
    picture: "back",
    key: "fallBack",
    able: ({ falls_back }) => falls_back,
  },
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

export function canDo(order: OrderName, kind: UnitKind): boolean {
  const { able } = ORDERS.find(({ name }) => name === order) ?? {};
  return !able || able(kind);
}

/** The orders that none of these kinds can ever carry out. */
export const neverUsed = (kinds: readonly UnitKind[]): OrderName[] =>
  kinds.length === 0
    ? []
    : ORDERS.map(({ name }) => name).filter((order) => !kinds.some((kind) => canDo(order, kind)));

/** The building whose place is looked for at once, and what it costs. */
export interface FirstBuilding {
  kind: string;
  price: number;
  /** For how long that is too much, in words. */
  wait: string;
}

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
  #never: readonly OrderName[] = [];
  /** What the order to build shows, if there is nothing to choose from. */
  readonly #costs = make("span", "costs");
  #building = "";
  readonly #buttons = new Map<OrderName, HTMLButtonElement>();
  readonly #refills: Readonly<Record<Load, Refill>> = {
    smoke: new Refill("cloud"),
    grenade: new Refill("grenade"),
  };
  /** The button that the mouse rests on. */
  pointed: OrderName | undefined;
  /** Whether all of those who build open tunnels. */
  #tunnels = false;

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
      cardFor(button, () => ({
        about: "order",
        order: name,
        able: !button.disabled,
        tunnels: this.#tunnels,
      }));
      if (refill) refill.button = button;
      this.#buttons.set(name, button);
      this.element.append(button);
    }
  }

  /** How many of them need a place. */
  get count(): number {
    // Two of them share the last one.
    const last = this.#never.includes("grenade") || this.#never.includes("fire") ? 0 : 1;
    return ORDERS.length - this.#never.length - last;
  }

  /** What nobody of these can ever do goes away, and the others move together. */
  limit(kinds: readonly UnitKind[]): void {
    this.#never = neverUsed(kinds);
    for (const [name, button] of this.#buttons) {
      if (name !== "grenade" && name !== "fire") show(button, !this.#never.includes(name));
    }
  }

  /** What a place is looked for at once, if there is such a thing. Otherwise there is a row first. */
  set building(first: FirstBuilding | undefined) {
    const { kind, price = 0, wait = "" } = first ?? {};
    const button = this.#buttons.get("structure");
    if (!button) return;
    // As in that row. The card says more.
    const words = kind === undefined ? "Build" : label(kind, 1);
    if (words !== this.#building) {
      this.#building = words;
      button.querySelector(".icon")?.replaceWith(kind === undefined ? icon("hammer") : mark(kind));
      const name = button.querySelector<HTMLElement>(".name");
      name?.replaceChildren(words, ...(kind === undefined ? [] : [this.#costs]));
    }
    write(this.#costs, wait ? `${price} ${wait}` : String(price));
    this.#costs.classList.toggle("dear", wait !== "");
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
    const builders = kinds.filter(({ can_build }) => can_build);
    this.#tunnels = builders.length > 0 && builders.every(({ digs_tunnels }) => digs_tunnels);
    const last = lastOf(kinds);
    for (const { name, able } of ORDERS) {
      if (this.#never.includes(name)) {
        this.#buttons.get(name)?.toggleAttribute("hidden", true);
        continue;
      }
      const button = this.#buttons.get(name);
      if (!button) continue;
      const allowed = !able || kinds.some(able);
      if (button.disabled === allowed) button.disabled = !allowed;
      if (name === "grenade" || name === "fire") button.hidden = name !== last;
      if (name === "fire") button.classList.toggle("away", !allowed);
    }
  }
}
