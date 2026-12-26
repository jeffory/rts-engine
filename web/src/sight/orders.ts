/** What the selected units can be told, as buttons with their keys. */

import { type IconName, icon } from "../icons.ts";
import type { Wish } from "../keys.ts";
import { explain, make, makeButton, press } from "./dom.ts";
import { hint } from "./key-hint.ts";

export type OrderName = "move" | "attack" | "stop" | "trench" | "structure" | "fire";

interface Order {
  name: OrderName;
  words: string;
  picture: IconName;
  /** Missing if it is given with the right mouse button. */
  key?: Wish;
  about: string;
}

const ORDERS: readonly Order[] = [
  { name: "move", words: "Move", picture: "move", about: "Right-click, or click here first" },
  {
    name: "attack",
    words: "Attack-move",
    picture: "attack",
    key: "attack",
    about: "They stop to fight whoever they meet on the way",
  },
  { name: "stop", words: "Stop", picture: "stop", key: "stop", about: "Forget all orders" },
  {
    name: "trench",
    words: "Dig a trench",
    picture: "spade",
    key: "trench",
    about: "Click where it starts, turns and ends",
  },
  {
    name: "structure",
    words: "Build a bunker",
    picture: "bunker",
    key: "bunker",
    about: "Press where it should stand, and drag towards what it should face",
  },
  // The last one, as it is hidden from most. Its room stays, or the others would move.
  {
    name: "fire",
    words: "Fire at a place",
    picture: "shell",
    key: "fire",
    about: "Until they get another order, whether they see anybody there or not",
  },
];

const NOT_THEM = "Only engineers can do this";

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
      this.#buttons.set(name, button);
      this.element.append(button);
    }
  }

  /** The button of the tool in use is lit. */
  set using(tool: OrderName | undefined) {
    for (const [name, button] of this.#buttons) if (name !== "stop") press(button, name === tool);
  }

  /** Whether anybody selected can do what not everybody can. */
  allow(can: Partial<Record<OrderName, boolean>>): void {
    for (const { name, about } of ORDERS) {
      const able = can[name] ?? true;
      const button = this.#buttons.get(name);
      if (!button) continue;
      if (button.disabled === able) button.disabled = !able;
      if (name === "fire") button.classList.toggle("away", !able);
      explain(button, able ? about : NOT_THEM);
    }
  }
}
