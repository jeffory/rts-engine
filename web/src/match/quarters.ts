/**
 * The building that is chosen: how it is, whom it trains, and where it sends
 * them. It stands where selected units do, and there are never both.
 */

import { cardFor } from "../cards/subjects.ts";
import { icon } from "../icons.ts";
import type { Key } from "../keys/key.ts";
import { keys } from "../keys.ts";
import { make, makeButton, measure, name as nameIt, show, write } from "../sight/dom.ts";
import { hint, hintAt } from "../sight/key-hint.ts";
import { building, mark } from "../sight/pictures.ts";
import type { School } from "../sim/ledger.ts";
import type { Action, BattleInfo, Course, UnitKind } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import { clock, count, label, short } from "../words.ts";
import { coursesOf, type Stand, schoolOf, whyNoTraining } from "./stand.ts";

/** By where they are, as in the row of buildings. */
const KEYS: readonly Key[] = ["KeyR", "KeyT", "KeyY", "KeyU", "KeyI"];

export interface QuartersUse {
  player: number;
  /** No units are selected. */
  idle(): boolean;
  order(action: Action): void;
  /** What was asked for cannot be done now. */
  refused(): void;
  centre(at: { x: number; z: number }): void;
}

interface Offer {
  course: Course;
  button: HTMLButtonElement;
  price: HTMLElement;
  wait: HTMLElement;
}

const NOTHING: School = { structure: -1, queue: [], done: 0, rally: undefined };

/** The ammunition drone counts as well. */
const headsOf = (kind: UnitKind | undefined): number =>
  (kind?.members ?? 1) + (kind?.companion == null ? 0 : 1);

export class Quarters {
  readonly element = make("section");
  readonly #use: QuartersUse;
  readonly #stand = makeButton("stand");
  readonly #name = make("h2");
  readonly #doing = make("p", "doing");
  readonly #queue = make("ol", "queue");
  readonly #left = make("i");
  readonly #walls = make("p", "count");
  readonly #offers = make("div", "orders");
  readonly #says = make("p", "says");
  #row: Offer[] = [];
  readonly #places: { button: HTMLButtonElement; kind: number }[] = [];
  #chosen: number | undefined;
  /** What it was last built for. */
  #kind = -1;
  #now: { stand: Stand; info: BattleInfo; all: readonly Structure[] } | undefined;

  constructor(use: QuartersUse) {
    this.#use = use;
    this.element.id = "quarters";
    this.element.hidden = true;
    this.element.setAttribute("aria-label", "Chosen building");
    this.#queue.setAttribute("aria-label", "In training");
    const facts = make(
      "div",
      "facts",
      this.#name,
      this.#doing,
      this.#queue,
      make("div", "walls", this.#left),
      this.#walls,
    );
    this.element.append(
      make("div", "single", this.#stand, facts),
      make("div", "side", this.#says, this.#offers),
    );
    this.#stand.addEventListener("click", () => {
      const at = this.chosen;
      if (at) this.#use.centre(at);
    });
    // Before everybody else, because these keys are for something else otherwise.
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
  }

  /** The building itself, as long as it stands and is ours. */
  get chosen(): Structure | undefined {
    return this.#now?.all.find(
      ({ id, owner }) => id === this.#chosen && owner === this.#use.player,
    );
  }

  choose(id: number | undefined): void {
    this.#chosen = id;
    this.#update();
  }

  /** New units go there from now on, or nowhere if it is the building itself. */
  rally(at: { x: number; z: number }, on: number | undefined): void {
    const { chosen } = this;
    if (!chosen) return;
    if (!this.#trains(chosen)) {
      this.#use.refused();
      return;
    }
    const to: [number, number] = [Math.round(at.x * 100), Math.round(at.z * 100)];
    const where = on === chosen.id ? {} : { at_cm: to };
    this.#use.order({ rally: { structure: chosen.id, ...where } });
  }

  /** Call when something may have changed. Outside of a match there is nothing to choose. */
  update(stand: Stand | undefined, info: BattleInfo | undefined, all: readonly Structure[]): void {
    this.#now = stand && info && { stand, info, all };
    this.#update();
  }

  #trains({ kind }: Structure): boolean {
    return this.#now !== undefined && coursesOf(this.#now.stand, kind).length > 0;
  }

  #update(): void {
    const { chosen } = this;
    show(this.element, chosen !== undefined);
    if (!chosen || !this.#now) {
      this.#chosen = undefined;
      return;
    }
    const { stand, info } = this.#now;
    const name = info.structures[chosen.kind]?.name ?? "?";
    if (this.#kind !== chosen.kind) this.#furnish(chosen.kind, name);
    const { queue, done, rally } = schoolOf(stand, chosen.id) ?? NOTHING;
    const [first] = queue;
    const course = this.#row.find(({ course }) => course.unit === first)?.course;
    const left = course ? Math.max(0, Math.ceil(course.seconds - done)) : 0;
    const who = info.unit_kinds[first ?? -1]?.name;
    const trains = this.#row.length > 0;
    const doing = !chosen.finished
      ? `Being built, ${chosen.health}%`
      : who
        ? `${label(who, 1)}, ready in ${clock(left)}`
        : trains
          ? "Trains nobody"
          : "";
    write(this.#doing, doing);
    this.#showQueue(queue, course ? done / course.seconds : 0, info);
    measure(this.#left, chosen.health);
    show(this.#walls, chosen.finished);
    const goes = !trains || !chosen.finished ? "" : rally ? ". New units go to the mark" : "";
    write(this.#walls, `Walls ${chosen.health}%${goes}`);
    for (const { course, button, price, wait } of this.#row) {
      const kind = info.unit_kinds[course.unit];
      const why = chosen.finished
        ? whyNoTraining(stand, course, headsOf(kind), queue.length)
        : "not yet";
      button.classList.toggle("dear", why !== "");
      write(price, String(course.supplies));
      write(wait, why || `${course.seconds} s`);
    }
  }

  /** For another kind of building. */
  #furnish(kind: number, name: string): void {
    const { stand, info } = this.#now ?? {};
    if (!stand || !info) return;
    this.#kind = kind;
    write(this.#name, label(name, 1));
    nameIt(this.#stand, `${label(name, 1)}: go there`);
    this.#stand.replaceChildren(building(name));
    this.#row = coursesOf(stand, kind).map((course, i) => {
      const unit = info.unit_kinds[course.unit];
      const [price, wait] = [make("b", "price"), make("span", "wait")];
      const words = course.count > 1 ? count(course.count, unit?.name ?? "?") : undefined;
      const button = makeButton(
        "to-train",
        mark(unit?.name ?? ""),
        make("i", "stroke"),
        hintAt(KEYS[i] ?? "", "small"),
        make("span", "name", words ?? short(unit?.name ?? "?")),
        make("span", "costs", icon("crate"), price),
        wait,
      );
      button.addEventListener("click", () => this.#train(course));
      cardFor(button, () => ({ about: "unit", kind: course.unit, alone: false }));
      return { course, button, price, wait };
    });
    this.#offers.replaceChildren(...this.#row.map(({ button }) => button));
    show(this.#queue, this.#row.length > 0);
    const how = "Right-click: where new units go. ";
    this.#says.replaceChildren(...(this.#row.length > 0 ? [how] : []), hint("kind"), " the next");
  }

  #showQueue(queue: readonly number[], share: number, info: BattleInfo): void {
    const most = this.#now?.stand.match.most_queued ?? 0;
    while (this.#places.length < most) {
      const place = this.#places.length;
      const button = makeButton("waiting");
      button.addEventListener("click", () => this.#cancel(place));
      this.#places.push({ button, kind: -1 });
      this.#queue.append(make("li", "", button));
    }
    this.#places.forEach((place, i) => {
      const { button } = place;
      const kind = queue[i] ?? -1;
      if (button.disabled !== kind < 0) button.disabled = kind < 0;
      measure(button, i === 0 && kind >= 0 ? Math.round(100 * Math.min(1, share)) : 0);
      if (place.kind === kind && button.hasAttribute("aria-label")) return;
      place.kind = kind;
      const name = info.unit_kinds[kind]?.name;
      button.replaceChildren(...(name ? [mark(name)] : []));
      nameIt(button, name ? `${label(name, 1)}: cancel` : "Free");
      button.title = name ? "Cancel. The price comes back" : "";
    });
  }

  #train({ unit }: Course): void {
    const { chosen } = this;
    const { stand, info } = this.#now ?? {};
    const course = this.#row.find(({ course }) => course.unit === unit)?.course;
    if (!chosen || !stand || !info || !course) return;
    const kind = info.unit_kinds[unit];
    const waiting = schoolOf(stand, chosen.id)?.queue.length ?? 0;
    if (!kind || !chosen.finished || whyNoTraining(stand, course, headsOf(kind), waiting)) {
      this.#use.refused();
      return;
    }
    this.#use.order({ train: { structure: chosen.id, kind: kind.name } });
  }

  #cancel(place: number): void {
    const { chosen } = this;
    if (chosen) this.#use.order({ cancel_training: { structure: chosen.id, place } });
  }

  /** The last one that waits, or the building itself while it is not finished. */
  #giveUp(chosen: Structure): void {
    const waiting = this.#now && schoolOf(this.#now.stand, chosen.id)?.queue.length;
    if (!chosen.finished) this.#use.order({ abandon_structure: { structure: chosen.id } });
    else if (waiting) this.#cancel(waiting - 1);
    else this.#use.refused();
  }

  /**
   * The next building that trains somebody, or the one before. The first one if
   * none is chosen. Returns false if there are none.
   */
  #next(by: 1 | -1): boolean {
    const { player } = this.#use;
    const all = this.#now?.all.filter((s) => s.owner === player && this.#trains(s)) ?? [];
    const at = all.findIndex(({ id }) => id === this.#chosen);
    const next = all[at < 0 ? 0 : (at + by + all.length) % all.length];
    if (next) this.choose(next.id);
    return next !== undefined;
  }

  #key(event: KeyboardEvent): void {
    const { chosen } = this;
    const wish = keys.wish(event);
    const by = event.shiftKey ? -1 : 1;
    if (!chosen) {
      // Tab has nothing else to do then. All other keys are for somebody else.
      if (wish !== "kind" || event.repeat || !this.#use.idle() || !this.#next(by)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const offer = event.shiftKey ? undefined : this.#row[KEYS.indexOf(keys.at(event) ?? "")];
    if (!offer && wish !== "kind" && wish !== "giveUp" && wish !== "away") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (offer) {
      if (!event.repeat) this.#train(offer.course);
    } else if (event.repeat) return;
    else if (wish === "kind") this.#next(by);
    else if (wish === "giveUp") this.#giveUp(chosen);
    else this.choose(undefined);
  }
}
