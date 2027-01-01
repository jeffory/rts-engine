/**
 * What the player has to spend, what that grows by, and how large the army is,
 * right above the map. Whoever asks for too much hears in the same place what
 * is missing.
 */

import { icon } from "../icons.ts";
import { explain, make, measure, show, write } from "../sight/dom.ts";
import { mark } from "../sight/pictures.ts";
import { gainsOf, levelIn, RankMark } from "../sight/rank.ts";
import type { UnitKind } from "../sim/module.ts";
import { amount } from "../words.ts";
import { armyIsFull, type Stand, shortOf, toldTogether } from "./stand.ts";

/** For how long something that was just spent or refused can be read. The styles have the same. */
const TOLD_MS = 2200;

export class Purse {
  readonly element = make("section");
  readonly #supplies = make("b", "supplies");
  readonly #changes = make("span", "changes");
  readonly #income = make("p", "income");
  readonly #heads = make("b");
  readonly #most = make("span");
  readonly #people = make("p", "heads");
  /** What the whole side has learned, if it learns together. */
  readonly #rank = new RankMark();
  readonly #level = make("span");
  readonly #lesson = make("p", "lesson", this.#rank.element, this.#level);
  readonly #share = make("i");
  readonly #army = make(
    "div",
    "army",
    this.#people,
    make("div", "share", this.#share),
    this.#lesson,
  );
  readonly #refusal = make("div", "refusal");
  #stand: Stand | undefined;
  /** Of which kind the picture beside their number is. */
  #kind: string | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** What stands beside the sum. */
  #told = 0;
  #forget: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.element.id = "purse";
    this.element.hidden = true;
    this.element.setAttribute("aria-label", "Supplies");
    this.#refusal.setAttribute("role", "status");
    this.element.append(
      icon("crate"),
      make("div", "", make("p", "sum", this.#supplies, this.#changes), this.#income),
      this.#army,
      this.#refusal,
    );
  }

  /** For a new battle. */
  clear(): void {
    this.#stand = undefined;
    this.#told = 0;
    this.#changes.replaceChildren();
    this.#refusal.replaceChildren();
  }

  /** `all` are the kinds of this battle, and `own` those that the player can have. */
  update(stand: Stand | undefined, all: readonly UnitKind[], own: readonly UnitKind[]): void {
    show(this.element, stand !== undefined);
    const before = this.#stand?.ledger;
    this.#stand = stand;
    if (!stand) return;
    this.#picture(own);
    const { supplies, spent, income, heads, coming, mostHeads } = stand.ledger;
    write(this.#supplies, amount(supplies));
    if (before && spent !== before.spent) this.#tell(before.spent - spent);
    if (income !== before?.income) this.#showIncome(income, before?.income);
    write(this.#heads, String(heads + coming));
    write(this.#most, `/${mostHeads}`);
    measure(
      this.#share,
      Math.min(100, Math.round((100 * (heads + coming)) / Math.max(1, mostHeads))),
    );
    this.#army.classList.toggle("full", armyIsFull(stand, all));
    this.#teach(stand);
  }

  /** Somebody wants something that costs more than there is. */
  tooDear(price: number): void {
    if (this.#stand) this.#refuse(shortOf(price, this.#stand.ledger));
  }

  /** Somebody wants more people than there may be. */
  noRoom(): void {
    this.#refuse("The army is full");
  }

  /** Somebody wants one more than there may be of a kind. `most` says how many that is. */
  enough(most: string): void {
    this.#refuse(most);
  }

  /** Somebody wants what needs something else first. `lacks` says what. */
  tooEarly(lacks: string): void {
    this.#refuse(`${lacks} first`);
  }

  /** A new part each time, because that begins its movement again. */
  #refuse(words: string): void {
    if (!words) return;
    this.#refusal.replaceChildren(make("p", "short", words));
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#refusal.replaceChildren(), TOLD_MS);
  }

  #tell(change: number): void {
    const all = toldTogether(this.#told, change);
    this.#told = all;
    const words = `${all < 0 ? "−" : "+"}${amount(Math.abs(all))}`;
    this.#changes.replaceChildren(make("b", `change ${all < 0 ? "out" : "in"}`, words));
    clearTimeout(this.#forget);
    this.#forget = setTimeout(() => {
      this.#told = 0;
      this.#changes.replaceChildren();
    }, TOLD_MS);
  }

  #showIncome(now: number, before: number | undefined): void {
    const way = before === undefined ? "" : now > before ? "more" : "less";
    this.#income.replaceChildren(make("span", way, `+${amount(now)} a minute`));
  }

  /** A soldier stands for all who fight like one, or else the first kind that fights. */
  #picture(own: readonly UnitKind[]): void {
    const fights = own.filter(({ weapons }) => weapons.length > 0);
    const kind = fights.some(({ uses_cover }) => uses_cover) ? "" : (fights[0]?.name ?? "");
    if (kind === this.#kind) return;
    this.#kind = kind;
    this.#people.replaceChildren(kind ? mark(kind) : icon("soldier"), this.#heads, this.#most);
  }

  #teach({ ours, ledger: { learned } }: Stand): void {
    const levels = ours.learns ?? [];
    show(this.#lesson, levels.length > 0);
    if (levels.length === 0) return;
    const [level, next] = [levelIn(learned, levels), levels[learned.level]];
    this.#rank.update(learned, 0, next !== undefined);
    write(this.#level, next ? `${learned.percent}%` : (level?.name ?? ""));
    const has = level && `${level.name}: ${gainsOf(level).toLowerCase()}.`;
    const way =
      next &&
      `${learned.percent}% of the way to ${next.name.toLowerCase()} (${gainsOf(next).toLowerCase()}).`;
    const how = `All of the ${ours.side} learns from every fight`;
    explain(this.#lesson, [has, way, how].filter((words) => words).join(" "));
  }
}
