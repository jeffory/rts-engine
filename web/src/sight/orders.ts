/** What the selected units can be told, as buttons with their keys. */

import { cardFor } from "../cards/subjects.ts";
import { type IconName, icon } from "../icons.ts";
import type { Wish } from "../keys.ts";
import type { UnitKind } from "../sim/module.ts";
import { make, makeButton, press } from "./dom.ts";
import { hint } from "./key-hint.ts";

export type OrderName =
  "move" | "attack" | "patrol" | "guard" | "stop" | "trench" | "structure" | "fire";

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
  {
    name: "trench",
    words: "Dig a trench",
    picture: "spade",
    key: "trench",
    able: ({ digs }) => digs,
  },
  {
    name: "structure",
    words: "Build a bunker",
    picture: "bunker",
    key: "bunker",
    able: ({ can_build }) => can_build,
  },
  // The last one, as it is hidden from most. Its room stays, or the others would move.
  {
    name: "fire",
    words: "Fire at a place",
    picture: "shell",
    key: "fire",
    able: ({ fires_at_places }) => fires_at_places,
  },
];

export class Orders {
  readonly element = make("div", "orders");
  readonly count = ORDERS.length;
  readonly #buttons = new Map<OrderName, HTMLButtonElement>();

  constructor(give: (order: OrderName) => void) {
    for (const { name, words, picture, key } of ORDERS) {
      const button = makeButton(
        "order",
        icon(picture),
        make("i", "stroke"),
        key ? hint(key) : make("kbd", "", icon("mouse")),
        make("span", "name", words),
      );
      button.addEventListener("click", () => give(name));
      cardFor(button, () => ({ about: "order", order: name, able: !button.disabled }));
      this.#buttons.set(name, button);
      this.element.append(button);
    }
  }

  /** The button of the tool in use is lit. */
  set using(tool: OrderName | undefined) {
    for (const [name, button] of this.#buttons) if (name !== "stop") press(button, name === tool);
  }

  /** Offers what any of these can do. */
  allow(kinds: readonly UnitKind[]): void {
    for (const { name, able } of ORDERS) {
      const allowed = !able || kinds.some(able);
      const button = this.#buttons.get(name);
      if (!button) continue;
      if (button.disabled === allowed) button.disabled = !allowed;
      if (name === "fire") button.classList.toggle("away", !allowed);
    }
  }
}
