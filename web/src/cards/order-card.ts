/** What an order does and how it is given, for whoever points at its button. */

import { atOnce } from "../buildings.ts";
import { icon } from "../icons.ts";
import { keys } from "../keys.ts";
import { make } from "../sight/dom.ts";
import { hint } from "../sight/key-hint.ts";
import { ORDERS, type OrderName } from "../sight/orders.ts";
import { ownKinds } from "../sim/kinds.ts";
import { buildingCard } from "./building-card.ts";
import { type Known, whoCan } from "./knowledge.ts";
import { SKETCHES } from "./sketches.ts";

const ABOUT: Readonly<Record<OrderName, () => string>> = {
  move: () =>
    "A right-click does this at once. They go together. Click twice, and each goes as fast as it can. Drag to choose which way they look there.",
  attack: () =>
    "They stop to fight whoever they meet on the way. Drag to choose which way they look there.",
  patrol: () =>
    "They go back and forth between here and there until they get another order, and fight whoever they meet. Shift adds more points.",
  guard: () =>
    "They stand around another unit of yours, go where it goes and shoot first at whoever threatens it. That ends when it is lost.",
  stop: () => "They forget all their orders and stay where they are.",
  back: () =>
    `They drop everything and run to your edge of the map, even when pinned down, and do not shoot. New people come there, and the wounded are treated. Creatures are faster: from those, stand and fight. Shift+${keys.label("fallBack")} chooses another place, but nobody new comes there.`,
  trench: () =>
    `Click where it starts, at every corner and where it ends. ${keys.label("dig")} digs it.`,
  structure: () =>
    "Choose a building. Then press where it should stand, and drag towards what it should face.",
  smoke: () =>
    "For some 20 seconds nobody sees or aims through it, on either side. Good for crossing open ground and for blinding a gun. Bad against creatures: they need no aim, and come out of it at once. Drag to turn it.",
  grenade: () =>
    "One of them throws it up to 25 metres. Whoever is not pinned runs from it, and vehicles do not notice it. By themselves they throw only at those who cannot get away: pinned squads, people in a bunker, and creatures that come running.",
  fire: () =>
    "They fire there until they get another order, whether they see anybody there or not.",
};

/** The same for those who would otherwise go for whoever shoots at them. */
const HOLDS =
  "Until their next order they no longer go for whoever shoots from afar, only for those who come close.";

/** `tunnels` is whether only those builders are selected who open some. */
export function orderCard(
  name: OrderName,
  able: boolean,
  known: Known,
  tunnels = false,
): HTMLElement {
  // Where a place is looked for at once, the order is about that one building.
  const kinds = ownKinds(known);
  const digs = kinds.some(({ can_build, digs }) => can_build && digs);
  const ours = known.skirmish?.sides.find(({ computer }) => !computer);
  const crew = { tunnels, others: !tunnels };
  const first = name === "structure" ? atOnce(known, ours, digs, crew) : undefined;
  const built = known.structures[first?.structure ?? -1]?.name;
  if (built) return buildingCard(built, known);
  const order = ORDERS.find((one) => one.name === name);
  const sketch = make("div", "sketch");
  sketch.innerHTML = `<svg viewBox="0 0 224 100" aria-hidden="true">${SKETCHES[name]()}</svg>`;
  const key = order?.key ? hint(order.key) : make("kbd", "", icon("mouse"));
  const card = make(
    "div",
    "card order-card",
    sketch,
    make("h3", "", key, order?.words ?? ""),
    make("p", "about", ABOUT[name]()),
  );
  if (name === "stop" && kinds.some(({ answers_fire }) => answers_fire)) {
    card.append(make("p", "about", HOLDS));
  }
  if (!able) card.append(make("p", "unable", whoCan(kinds.filter(order?.able ?? Boolean))));
  return card;
}
