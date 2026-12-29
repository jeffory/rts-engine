/**
 * The selected units, standing on the lower edge of the sight: one of them
 * large, or several in a row, and what they can be told beside them.
 */

import { type Clicks, cardFor } from "../cards/subjects.ts";
import { type IconName, icon } from "../icons.ts";
import type { Selection } from "../input/selection.ts";
import { strengthOf } from "../render/health-bars.ts";
import { ownKinds } from "../sim/kinds.ts";
import type { BattleInfo, Level, UnitKind } from "../sim/module.ts";
import { isJoined, type Tended } from "../sim/refuge.ts";
import type { Load, Wait } from "../sim/throws.ts";
import { label, short } from "../words.ts";
import { make, makeButton, name as nameIt, show, write } from "./dom.ts";
import { HealthScale } from "./health-scale.ts";
import { type FirstBuilding, type OrderName, Orders } from "./orders.ts";
import { portrait } from "./pictures.ts";
import { gainsOf, RankLine, RankMark } from "./rank.ts";
import {
  arrange,
  bestOf,
  type Companion,
  companionOf,
  doing,
  type Plight,
  type Progress,
  plightOf,
  type Roster,
  type UnitState,
  worksIn,
} from "./roster.ts";

/** A row stays as it is for this long after a click, or a second one would miss. */
const HOLD_MS = 400;
const FEWEST = 3;

export const PLIGHTS: Readonly<Record<Plight, IconName>> = {
  back: "back",
  charge: "charge",
  pinned: "pinned",
  held: "stop",
  fire: "fire",
  joins: "joins",
  dig: "spade",
  build: "hammer",
  grow: "grow",
  idle: "idle",
};
/** The worst first. */
const ORDER_OF_PLIGHTS: readonly Plight[] = [
  ...(["pinned", "back", "charge", "held", "fire"] as const),
  ...(["joins", "dig", "build", "grow", "idle"] as const),
];

/** After how many of them there are. */
const STATES: Readonly<Record<Plight, string>> = {
  back: "falling back",
  charge: "charging",
  pinned: "pinned down",
  held: "holding fire",
  fire: "under fire",
  joins: "getting better",
  dig: "digging",
  build: "building",
  grow: "going to grow",
  idle: "with nothing to do",
};

export interface BenchActions {
  select(units: number[]): void;
  remove(units: number[]): void;
  /** Brings units into view. */
  centre(units: number[]): void;
  /** `other` is whether Shift is down. */
  order(order: OrderName, other: boolean): void;
}

type Known = Pick<BattleInfo, "unit_kinds"> & { levels: readonly Level[] };

/** What a unit suffers or does as a picture, changed only when it is another. */
class PlightMark {
  readonly element: HTMLElement;
  #shown: Plight | undefined;

  constructor(className: string) {
    this.element = make("span", className);
    this.element.hidden = true;
  }

  set(plight: Plight | undefined): void {
    if (plight === this.#shown) return;
    this.#shown = plight;
    show(this.element, plight !== undefined);
    if (!plight) return;
    this.element.dataset.plight = plight;
    this.element.replaceChildren(icon(PLIGHTS[plight]));
  }
}

const strengthIn = (state: UnitState, kind: UnitKind | undefined): number =>
  Math.max(1, Math.round(strengthOf(state.health, kind?.members ?? 1)));

/** "7 of 8 soldiers, 71%", or "2 of 2 soldiers, 80%. Ammo drone 100%" */
function describeHealth(
  state: UnitState,
  kind: UnitKind | undefined,
  companion: Companion | undefined,
): string {
  const members = kind?.members ?? 1;
  const strength = strengthIn(state, kind);
  if (members === 1) return `${kind?.steers ? "Hull" : "Health"} ${strength}%`;
  const who = kind?.movement === "foot" ? "soldiers" : "left";
  const people = `${state.health.length} of ${members} ${who}, ${strength}%`;
  if (!companion?.health) return people;
  return `${people}. ${label(companion.name, 1)} ${companion.health}%`;
}

/** The next one who comes to a unit, if somebody does. */
const comingTo = ({ tended }: UnitState): Tended | undefined =>
  tended && isJoined(tended) ? tended : undefined;

const ONE: Clicks = { click: "only this one", shift: "leave it out" };
const SOME: Clicks = { click: "only these", shift: "leave them out" };

/** What it means for a unit that it has lost what goes along with it. */
const without = (companion: Companion | undefined): string =>
  companion && companion.health === 0 ? `${label(companion.name, 1)} lost, slow to reload` : "";

/** The only selected unit. */
class Single {
  /** The battlefield behind it can be clicked, so it is only for the keyboard. */
  readonly #stand = makeButton("stand");
  readonly #name = make("h2");
  readonly #plight = new PlightMark("plight");
  readonly #doing = make("span");
  readonly #scale = new HealthScale();
  readonly #count = make("p", "count");
  readonly #slow = make("p", "slow");
  readonly #rank = new RankLine();
  readonly element = make(
    "div",
    "single",
    this.#stand,
    make(
      "div",
      "facts",
      this.#name,
      this.#rank.element,
      make("p", "doing", this.#plight.element, this.#doing),
      this.#scale.element,
      this.#count,
      this.#rank.gains,
      this.#slow,
    ),
  );
  #kind = -1;

  constructor(centre: () => void) {
    this.#stand.addEventListener("click", centre);
    cardFor(this.#stand, () => ({ about: "unit", kind: this.#kind, alone: true }), "through");
  }

  update(
    state: UnitState,
    { unit_kinds, levels }: Known,
    progress: Partial<Progress> | undefined,
  ): void {
    const kind = unit_kinds[state.kind];
    const companion = companionOf(state, unit_kinds);
    if (state.kind !== this.#kind) {
      this.#kind = state.kind;
      const name = kind?.name ?? "?";
      write(this.#name, label(name, 1));
      nameIt(this.#stand, `${label(name, 1)}: go there`);
      this.#stand.replaceChildren(portrait(name));
    }
    this.#plight.set(plightOf(state, worksIn(kind), kind?.used_up));
    write(this.#doing, doing(state, progress));
    this.#scale.update(state.health, kind?.members ?? 1, companion, comingTo(state));
    write(this.#count, describeHealth(state, kind, companion));
    write(this.#slow, without(companion));
    show(this.#slow, companion?.health === 0);
    this.#rank.update(state.learned, levels);
  }
}

/** One unit in the row, or all of one kind. */
class Card {
  units: readonly number[] = [];
  readonly #plight = new PlightMark("plight");
  readonly #count = make("b");
  /** How many of one kind suffer or do that. */
  readonly #afflicted = make("b", "afflicted");
  readonly #body = make("span", "body");
  readonly #scale = new HealthScale();
  readonly #name = make("span", "name");
  readonly #rank = new RankMark();
  readonly #button = makeButton(
    "",
    make("span", "above", this.#count, this.#plight.element, this.#afflicted),
    this.#body,
    this.#rank.element,
    this.#scale.element,
    this.#name,
  );
  readonly element = make("li", "", this.#button);
  #kind = -1;
  /** What they do and how they are. */
  #now = "";

  constructor(kind: string, actions: BenchActions) {
    this.#body.append(portrait(kind));
    cardFor(this.#button, () => ({
      about: "unit",
      kind: this.#kind,
      alone: false,
      now: this.#now,
      clicks: this.units.length === 1 ? ONE : SOME,
    }));
    this.#button.addEventListener("click", (event) => {
      const units = [...this.units];
      if (event.shiftKey) actions.remove(units);
      else if (event.detail === 2) actions.centre(units);
      else actions.select(units);
    });
  }

  update(roster: Roster, { unit_kinds: kinds, levels }: Known, selection: Selection): void {
    const states = this.units.flatMap((unit) => roster.units.get(unit) ?? []);
    const [first] = states;
    if (!first) return;
    this.#kind = first.kind;
    const kind = kinds[first.kind];
    const name = kind?.name ?? "?";
    const plights = states.map((state) => plightOf(state, worksIn(kind), kind?.used_up));
    const worst = ORDER_OF_PLIGHTS.find((plight) => plights.includes(plight));
    this.#plight.set(worst);
    this.#button.classList.toggle(
      "pinned",
      plights.every((plight) => plight === "pinned"),
    );
    const { picked } = selection;
    const gone = !this.units.some((unit) => selection.has(unit));
    this.#button.classList.toggle("left-out", gone || (picked ?? first.kind) !== first.kind);
    this.#button.classList.toggle("in-use", picked === first.kind);
    const best = bestOf(states);
    const some = best && best.count < states.length ? best.count : 0;
    this.#rank.update(best && { level: best.level, percent: 0 }, some);
    const level = levels[(best?.level ?? 0) - 1];
    if (states.length === 1) {
      const companion = companionOf(first, kinds);
      this.#scale.update(first.health, kind?.members ?? 1, companion, comingTo(first));
      write(this.#name, short(name));
      write(this.#count, "");
      write(this.#afflicted, "");
      const does = doing(first);
      const gains = level && `${level.name}: ${gainsOf(level).toLowerCase()}`;
      const facts = [describeHealth(first, kind, companion), without(companion), gains];
      const health = facts.filter((words) => words).join(". ");
      this.#now = `${does}, ${health.charAt(0).toLowerCase()}${health.slice(1)}`;
      nameIt(this.#button, `${label(name, 1)}: ${does.toLowerCase()}, ${health}`);
      return;
    }
    const strength = states.reduce((sum, state) => sum + strengthIn(state, kind), 0);
    const mean = Math.round(strength / states.length);
    this.#scale.update([mean], 1);
    write(this.#name, short(name));
    write(this.#count, `×${states.length}`);
    const afflicted = plights.filter((plight) => plight === worst).length;
    write(this.#afflicted, worst ? String(afflicted) : "");
    const trouble = worst ? `, ${afflicted} ${STATES[worst]}` : "";
    const lost = states.filter((state) => companionOf(state, kinds)?.health === 0).length;
    const slow = lost > 0 ? `, ${lost} slow to reload` : "";
    const better = level && best ? `. ${level.name}: ${some ? best.count : "all"}` : "";
    const rest = `${mean}%${trouble}${slow}${better}`;
    this.#now = `${states.length} of them, ${rest}`;
    const all = `${states.length} ${label(name, states.length).toLowerCase()}`;
    nameIt(this.#button, `${all}, ${rest}`);
  }
}

export class Bench {
  /** The room that there is. What stands in it is hidden if nothing is selected. */
  readonly element = make("div", "bench");
  readonly #panel = make("section");
  readonly #single = new Single(() => {
    if (this.#alone !== undefined) this.#actions.centre([this.#alone]);
  });
  readonly #line = make("ol", "line");
  readonly #orders: Orders;
  readonly #says = make("p", "says");
  readonly #actions: BenchActions;
  /** Shown above the orders, unless a kind is picked out. */
  note = "";
  /** Kept for the whole battle, by unit or kind. */
  readonly #cards = new Map<string, Card>();
  #row: Card[] = [];
  #battle: BattleInfo | undefined;
  #alone: number | undefined;
  /** How many units fit in. */
  #most = 8;
  /** What the row was last arranged for. */
  #arranged = "";
  #holdUntil = 0;

  /** `menu` takes the place of the orders while it is shown. */
  constructor(actions: BenchActions, menu: HTMLElement) {
    const hold = (act: (units: number[]) => void) => (units: number[]) => {
      this.#holdUntil = performance.now() + HOLD_MS;
      act(units);
    };
    this.#actions = {
      ...actions,
      select: hold(actions.select),
      remove: hold(actions.remove),
      centre: hold(actions.centre),
    };
    this.#orders = new Orders(actions.order);
    this.#panel.id = "selection";
    this.#panel.setAttribute("aria-label", "Selected units");
    this.#panel.hidden = this.#single.element.hidden = this.#line.hidden = true;
    const side = make("div", "side", this.#says, this.#orders.element, menu);
    this.#panel.append(this.#single.element, this.#line, side);
    this.element.append(this.#panel);
    new ResizeObserver(() => this.#measure()).observe(this.element);
  }

  set using(tool: OrderName | undefined) {
    this.#orders.using = tool;
  }

  /** What a place is looked for at once, if there is such a thing. */
  set building(first: FirstBuilding | undefined) {
    this.#orders.building = first;
  }

  /** Call when there may be another battle. Only what somebody there can do is offered. */
  limit(battle: BattleInfo | undefined): void {
    if (battle === this.#battle) return;
    this.#battle = battle;
    this.#orders.limit(battle ? ownKinds(battle) : []);
    this.#arranged = "";
    this.#measure();
  }

  /** The order whose button the mouse rests on. */
  get pointed(): OrderName | undefined {
    return this.#panel.hidden ? undefined : this.#orders.pointed;
  }

  /** How long those of the selected units who have any have to wait for the next. */
  wait(what: Load, waits: readonly Wait[]): void {
    this.#orders.wait(what, waits);
  }

  /** For a new battle. */
  reset(): void {
    this.#cards.clear();
    this.#arranged = "";
    this.#holdUntil = 0;
  }

  /** `progress` is about the only selected unit, if it digs, builds or holds its fire. */
  update(
    now: number,
    selection: Selection,
    roster: Roster,
    known: Known,
    progress: Partial<Progress> | undefined,
  ): void {
    const { unit_kinds: kinds } = known;
    if (now >= this.#holdUntil || selection.size === 0) this.#arrange(selection, roster, kinds);
    const alone = this.#alone === undefined ? undefined : roster.units.get(this.#alone);
    if (alone) this.#single.update(alone, known, progress);
    for (const card of this.#row) card.update(roster, known, selection);
    const only = kinds[selection.picked ?? -1];
    write(this.#says, only ? `${label(only.name, 2)}. Tab: the next` : this.note);
  }

  /** Puts others in their places, if others are selected than before. */
  #arrange(selection: Selection, roster: Roster, kinds: Known["unit_kinds"]): void {
    const { units, picked } = selection;
    const arranged = `${this.#most} ${picked} ${units.join()}`;
    if (arranged === this.#arranged) return;
    this.#arranged = arranged;
    const places = arrange(units, roster, this.#most);
    this.#alone = places.length === 1 && places[0]?.length === 1 ? places[0][0] : undefined;
    this.#row =
      this.#alone === undefined ? places.map((some) => this.#card(some, roster, kinds)) : [];
    this.#line.replaceChildren(...this.#row.map(({ element }) => element));
    show(this.#single.element, this.#alone !== undefined);
    show(this.#line, this.#row.length > 0);
    show(this.#panel, places.length > 0);
    const present = roster.kindsOf(units).filter((kind) => (picked ?? kind) === kind);
    this.#orders.allow(present.flatMap((kind) => kinds[kind] ?? []));
  }

  #card(units: number[], roster: Roster, kinds: Known["unit_kinds"]): Card {
    const kind = roster.units.get(units[0] ?? -1)?.kind ?? -1;
    const key = units.length === 1 ? `unit ${units[0]}` : `kind ${kind}`;
    let card = this.#cards.get(key);
    if (!card) {
      card = new Card(kinds[kind]?.name ?? "?", this.#actions);
      this.#cards.set(key, card);
    }
    card.units = units;
    return card;
  }

  /** Only when the window changes, because it has the page laid out. */
  #measure(): void {
    const styles = getComputedStyle(this.element);
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const rems = (name: string) => Number.parseFloat(styles.getPropertyValue(name)) * rem;
    const orders = this.#orders.count * rems("--order") + rems("--gap");
    const room = this.element.clientWidth - orders;
    this.#most = Math.max(FEWEST, Math.floor(room / rems("--unit")));
  }
}
