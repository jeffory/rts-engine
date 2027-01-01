/** The parts of the panel of a chosen building. What they say is decided elsewhere. */

import { cardFor } from "../cards/subjects.ts";
import { icon } from "../icons.ts";
import type { Key } from "../keys/key.ts";
import { make, makeButton, measure, name as nameIt, press, show, write } from "../sight/dom.ts";
import { hint, hintAt } from "../sight/key-hint.ts";
import { filling, mark } from "../sight/pictures.ts";
import type { BattleInfo, Course } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import { amount, count, label, short } from "../words.ts";
import { Price } from "./price.ts";
import type { School, Yard } from "./schools.ts";
import type { Refusal } from "./stand.ts";

const percent = (share: number): number => Math.round(100 * Math.min(1, Math.max(0, share)));

interface Place {
  element: HTMLElement;
  button: HTMLButtonElement;
  sign: HTMLElement;
  back: HTMLElement;
  /** What it was last made for. */
  kind: number;
}

/** Who waits in one building. The first fills up, and a click on a place takes that one out. */
export class Places {
  readonly element = make("ol", "places");
  readonly #all: Place[] = [];
  readonly #cancel: (place: number) => void;

  constructor(cancel: (place: number) => void) {
    this.#cancel = cancel;
    this.element.setAttribute("aria-label", "In training");
  }

  /** `priceOf` is what comes back for one of a kind. */
  update(
    most: number,
    { queue, share }: Yard,
    { unit_kinds }: Pick<BattleInfo, "unit_kinds">,
    priceOf: (kind: number) => number,
  ): void {
    while (this.#all.length < most) this.#add(this.#all.length);
    this.#all.forEach((place, i) => {
      const { button, sign, back, element } = place;
      const kind = queue[i] ?? -1;
      if (i === 0) measure(element, kind < 0 ? 0 : percent(share));
      if (place.kind === kind) return;
      place.kind = kind;
      element.className = kind < 0 ? "free" : i === 0 ? "first" : "";
      const name = unit_kinds[kind]?.name;
      button.disabled = name === undefined;
      sign.replaceChildren(...(name ? [i === 0 ? filling(name) : mark(name)] : []));
      write(back, name ? `+${amount(priceOf(kind))}` : "");
      nameIt(button, name ? `${label(name, 1)}: cancel` : "Free");
    });
  }

  #add(at: number): void {
    const [sign, back] = [make("span", "sign"), make("b")];
    const button = makeButton("place", sign, make("span", "undo", icon("lost"), back));
    button.disabled = true;
    nameIt(button, "Free");
    button.addEventListener("click", () => this.#cancel(at));
    const element = make("li", "free", button);
    this.#all.push({ element, button, sign, back, kind: -1 });
    this.element.append(element);
  }
}

interface Cell {
  element: HTMLElement;
  button: HTMLButtonElement;
  sign: HTMLElement;
  waiting: HTMLElement;
  id: number;
  shown: string;
}

/** Several buildings of one kind, with whom each of them trains and how many wait there. */
export class Cells {
  readonly element = make("ol", "places among");
  readonly #all: Cell[] = [];
  readonly #choose: (id: number) => void;

  constructor(choose: (id: number) => void) {
    this.#choose = choose;
    this.element.setAttribute("aria-label", "Chosen buildings");
  }

  /** `says` is what one of them does, for whoever has it read out. */
  update(
    chosen: readonly Structure[],
    { unit_kinds, structures }: Pick<BattleInfo, "unit_kinds" | "structures">,
    yardOf: (one: Structure) => Yard,
    says: (one: Structure) => string,
  ): void {
    while (this.#all.length < chosen.length) this.#add();
    this.element.classList.toggle("many", chosen.length > 10);
    this.#all.forEach((cell, i) => {
      const { button, sign, waiting, element } = cell;
      const one = chosen[i];
      show(element, one !== undefined);
      if (!one) return;
      cell.id = one.id;
      const { queue, share } = yardOf(one);
      const own = structures[one.kind]?.name ?? "?";
      const trained = one.finished ? unit_kinds[queue[0] ?? -1]?.name : undefined;
      const shown = trained ?? own;
      if (shown !== cell.shown) {
        cell.shown = shown;
        sign.replaceChildren(filling(shown));
      }
      // Of one that is not finished, as much as stands already.
      measure(element, one.finished ? (trained ? percent(share) : 0) : one.health);
      write(waiting, trained ? String(queue.length) : "");
      element.classList.toggle("first", trained !== undefined);
      element.classList.toggle("free", trained === undefined);
      element.classList.toggle("hurt", one.finished && one.health < 50);
      nameIt(button, `${label(own, 1)} ${i + 1}: ${says(one)}. Click chooses only this one`);
    });
  }

  #add(): void {
    const [sign, waiting] = [make("span", "sign"), make("b")];
    const button = makeButton("place", sign, waiting);
    const element = make("li", "", button);
    const cell: Cell = { element, button, sign, waiting, id: -1, shown: "" };
    button.addEventListener("click", () => this.#choose(cell.id));
    this.#all.push(cell);
    this.element.append(element);
  }
}

interface Tab {
  name: string;
  button: HTMLButtonElement;
  waiting: HTMLElement;
}

/** All kinds of buildings that train somebody, with how many wait in each. */
export class Tabs {
  readonly element = make("div", "build-groups");
  readonly #tabs = new Map<number, Tab>();
  readonly #next = make("span", "next", hint("kind"), " the next");
  readonly #choose: (kind: number) => void;
  #shown = "";

  constructor(choose: (kind: number) => void) {
    this.#choose = choose;
  }

  update(
    schools: readonly School[],
    chosen: number,
    { structures }: Pick<BattleInfo, "structures">,
  ): void {
    const kinds = schools.map(({ kind }) => kind);
    if (kinds.join() !== this.#shown) {
      this.#shown = kinds.join();
      this.#tabs.clear();
      for (const kind of kinds) this.#tabs.set(kind, this.#make(kind, structures[kind]?.name));
      const buttons = [...this.#tabs.values()].map(({ button }) => button);
      this.element.replaceChildren(...buttons, this.#next);
    }
    // Whoever has only one is there already.
    show(
      this.#next,
      kinds.some((kind) => kind !== chosen),
    );
    for (const { kind, waiting, share } of schools) {
      const tab = this.#tabs.get(kind);
      if (!tab) continue;
      press(tab.button, kind === chosen);
      write(tab.waiting, waiting > 0 ? String(waiting) : "");
      nameIt(tab.button, waiting > 0 ? `${tab.name}, ${waiting} in training` : tab.name);
      tab.button.classList.toggle("works", waiting > 0);
      measure(tab.button, percent(share));
    }
  }

  #make(kind: number, called = "?"): Tab {
    const name = label(called, 1);
    const waiting = make("b", "many");
    const button = makeButton("build-group", name, waiting, make("i", "far"));
    button.addEventListener("click", () => this.#choose(kind));
    return { name, button, waiting };
  }
}

const REFUSALS: Readonly<Record<Exclude<Refusal, "price" | "needs" | "most">, string>> = {
  unfinished: "Not yet",
  queue: "Queue full",
  army: "Army full",
};

/** Why nobody gets more of a kind than so many. */
export const atMost = (most: number): string =>
  most === 1 ? "One at a time" : `${most} at a time`;

interface Offer {
  course: Course;
  button: HTMLButtonElement;
  price: Price;
  why: HTMLElement;
}

/** Whom the chosen building trains, with what that costs. */
export class Offers {
  readonly element = make("div", "build-row");
  readonly #train: (course: Course, many: boolean) => void;
  readonly #keys: readonly Key[];
  readonly #lacks: (course: Course) => string;
  #row: readonly Offer[] = [];

  /** `lacks` says what has to stand before somebody can be trained, if it does not. */
  constructor(
    keys: readonly Key[],
    train: (course: Course, many: boolean) => void,
    lacks: (course: Course) => string,
  ) {
    [this.#keys, this.#train, this.#lacks] = [keys, train, lacks];
  }

  /** For another kind of building. `many` is how many it is with Shift. */
  furnish(
    courses: readonly Course[],
    { unit_kinds }: Pick<BattleInfo, "unit_kinds">,
    many: number,
  ): void {
    this.#row = courses.map((course, i) => {
      const name = unit_kinds[course.unit]?.name ?? "?";
      const [price, why] = [new Price(), make("span", "why")];
      const button = makeButton(
        "to-build",
        filling(name),
        make("i", "stroke"),
        hintAt(this.#keys[i] ?? "", "small"),
        make("span", "name", course.count > 1 ? count(course.count, name) : short(name)),
        price.element,
        why,
      );
      button.addEventListener("click", ({ shiftKey }) => this.#train(course, shiftKey));
      const most = Math.min(many, course.most ?? many);
      const clicks = { click: "trains one", ...(most > 1 && { shift: `trains ${most}` }) };
      cardFor(button, () => {
        const lacks = this.#lacks(course);
        return { about: "unit", kind: course.unit, alone: false, clicks, lacks };
      });
      return { course, button, price, why };
    });
    const nobody = make("p", "nobody", "Trains nobody");
    this.element.replaceChildren(
      ...(this.#row.length > 0 ? this.#row.map(({ button }) => button) : [nobody]),
    );
  }

  #says(course: Course, refusal: Refusal | undefined): string {
    if (!refusal || refusal === "price") return "";
    if (refusal === "needs") return this.#lacks(course);
    if (refusal === "most") return atMost(course.most ?? 1);
    return REFUSALS[refusal];
  }

  /** `refusalOf` says why somebody cannot be trained, and `waitFor` when it can be paid. */
  update(
    supplies: number,
    refusalOf: (course: Course) => Refusal | undefined,
    waitFor: (price: number) => string,
  ): void {
    for (const { course, button, price, why } of this.#row) {
      const refusal = refusalOf(course);
      const other = this.#says(course, refusal);
      button.classList.toggle("dear", refusal === "price");
      button.classList.toggle("waits", other !== "");
      measure(button, refusal === "price" ? percent(supplies / course.supplies) : 100);
      write(why, other);
      price.update(course.supplies, waitFor(course.supplies) || `${course.seconds} s`);
    }
  }
}
