/**
 * The building that is chosen, or several of one kind: how they are, whom they
 * train, and where they send them. It stands where selected units do, and there
 * are never both.
 */

import { cardFor } from "../cards/subjects.ts";
import { icon } from "../icons.ts";
import type { Key } from "../keys/key.ts";
import { keys } from "../keys.ts";
import { make, makeButton, measure, name as nameIt, show, write } from "../sight/dom.ts";
import { hint, hintAt } from "../sight/key-hint.ts";
import { building, mark } from "../sight/pictures.ts";
import type { School } from "../sim/ledger.ts";
import type { Action, BattleInfo, Course } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import { clock, count, label, short } from "../words.ts";
import { shareOut } from "./share-out.ts";
import { coursesOf, headsOf, type Stand, schoolOf, whyNoTraining } from "./stand.ts";

/** By where they are, as in the row of buildings. */
const KEYS: readonly Key[] = ["KeyR", "KeyT", "KeyY", "KeyU", "KeyI"];
/** How many are trained at once with Shift. */
const MANY = 5;

export interface QuartersUse {
  player: number;
  /** No units are selected. */
  idle(): boolean;
  order(action: Action): void;
  /** What was asked for cannot be done now. */
  refused(): void;
  /** That is because it costs this much, or because the army is full. */
  tooDear(price: number): void;
  noRoom(): void;
  centre(at: { x: number; z: number }): void;
}

interface Offer {
  course: Course;
  button: HTMLButtonElement;
  price: HTMLElement;
  wait: HTMLElement;
}

/** One of several buildings. */
interface Cell {
  button: HTMLButtonElement;
  waiting: HTMLElement;
  id: number;
}

const NOTHING: School = { structure: -1, queue: [], done: 0, rally: undefined };

export class Quarters {
  readonly element = make("section");
  readonly #use: QuartersUse;
  readonly #stand = makeButton("stand");
  readonly #name = make("h2");
  readonly #doing = make("p", "doing");
  readonly #queue = make("ol", "queue");
  /** All of them, if there are several. */
  readonly #among = make("ol", "queue among");
  readonly #left = make("i");
  readonly #walls = make("p", "count");
  readonly #offers = make("div", "orders");
  readonly #says = make("p", "says");
  #row: Offer[] = [];
  readonly #places: { button: HTMLButtonElement; kind: number }[] = [];
  #cells: Cell[] = [];
  #chosen: readonly number[] = [];
  /** When each was told last to train somebody, as a number that goes up. */
  readonly #used = new Map<number, number>();
  #orders = 0;
  /** The one that the camera went to last. */
  #visited = 0;
  /** What it was last built for. */
  #kind = -1;
  #now: { stand: Stand; info: BattleInfo; all: readonly Structure[] } | undefined;

  constructor(use: QuartersUse) {
    this.#use = use;
    this.element.id = "quarters";
    this.element.hidden = true;
    this.element.setAttribute("aria-label", "Chosen building");
    this.#queue.setAttribute("aria-label", "In training");
    this.#among.setAttribute("aria-label", "Chosen buildings");
    const facts = make(
      "div",
      "facts",
      this.#name,
      this.#doing,
      this.#queue,
      this.#among,
      make("div", "walls", this.#left),
      this.#walls,
    );
    this.element.append(
      make("div", "single", this.#stand, facts),
      make("div", "side", this.#says, this.#offers),
    );
    this.#stand.addEventListener("click", () => {
      const { chosen } = this;
      const at = chosen[this.#visited++ % Math.max(1, chosen.length)];
      if (at) this.#use.centre(at);
    });
    // Before everybody else, because these keys are for something else otherwise.
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
  }

  /** Those of them that still stand and are ours. */
  get chosen(): readonly Structure[] {
    if (this.#chosen.length === 0) return [];
    const { player } = this.#use;
    const all = this.#now?.all.filter(({ owner }) => owner === player) ?? [];
    return all.filter(({ id }) => this.#chosen.includes(id));
  }

  /** All of them have to be of one kind. */
  choose(...ids: readonly number[]): void {
    this.#chosen = ids;
    this.#visited = 0;
    this.#update();
  }

  /** Every building of the player that is of the same kind as this one, wherever it is. */
  chooseAll(like: number): void {
    const { player } = this.#use;
    const all = this.#now?.all.filter(({ owner }) => owner === player) ?? [];
    const kind = all.find(({ id }) => id === like)?.kind;
    this.choose(...all.filter((one) => one.kind === kind).map(({ id }) => id));
  }

  /** New units go there from now on, or nowhere if it is one of the buildings themselves. */
  rally(at: { x: number; z: number }, on: number | undefined): void {
    const { chosen } = this;
    const [first] = chosen;
    if (!first) return;
    if (!this.#trains(first)) {
      this.#use.refused();
      return;
    }
    const to: [number, number] = [Math.round(at.x * 100), Math.round(at.z * 100)];
    const where = chosen.some(({ id }) => id === on) ? {} : { at_cm: to };
    for (const { id } of chosen) this.#use.order({ rally: { structure: id, ...where } });
  }

  /** Call when something may have changed. Outside of a match there is nothing to choose. */
  update(stand: Stand | undefined, info: BattleInfo | undefined, all: readonly Structure[]): void {
    this.#now = stand && info && { stand, info, all };
    this.#update();
  }

  #trains({ kind }: Structure): boolean {
    return this.#now !== undefined && coursesOf(this.#now.stand, kind).length > 0;
  }

  #school({ id }: Structure): School {
    return (this.#now && schoolOf(this.#now.stand, id)) ?? NOTHING;
  }

  /** For how many seconds a building is busy with those who wait there. */
  #busyFor(one: Structure): number {
    const { queue, done } = this.#school(one);
    const all = queue.map((unit) => this.#courseOf(unit)?.seconds ?? 0);
    return Math.max(0, all.reduce((sum, seconds) => sum + seconds, 0) - done);
  }

  #courseOf(unit: number | undefined): Course | undefined {
    return this.#row.find(({ course }) => course.unit === unit)?.course;
  }

  /** For how many seconds the first of those who wait there goes on training. */
  #leftOf(one: Structure): number {
    const { queue, done } = this.#school(one);
    return Math.max(0, Math.ceil((this.#courseOf(queue[0])?.seconds ?? 0) - done));
  }

  #update(): void {
    const { chosen } = this;
    const [first] = chosen;
    show(this.element, first !== undefined);
    if (!first || !this.#now) {
      this.#chosen = [];
      return;
    }
    const { stand, info } = this.#now;
    const kind = info.structures[first.kind];
    const name = kind?.name ?? "?";
    if (this.#kind !== first.kind) this.#furnish(first.kind, name);
    const several = chosen.length > 1;
    write(
      this.#name,
      several ? `${chosen.length} ${label(name, 2).toLowerCase()}` : label(name, 1),
    );
    write(
      this.#doing,
      several ? this.#doneByAll(chosen) : this.#doneBy(first, kind?.grows === true),
    );
    show(this.#queue, this.#row.length > 0 && !several);
    show(this.#among, several);
    if (several) this.#showCells(chosen, info, name);
    else {
      const { queue, done } = this.#school(first);
      const course = this.#courseOf(queue[0]);
      this.#showQueue(queue, course ? done / course.seconds : 0, info);
    }
    const health = Math.min(...chosen.map(({ health }) => health));
    const stands = chosen.some(({ finished }) => finished);
    measure(this.#left, several && !stands ? 0 : health);
    show(this.#walls, stands);
    const goes = this.#row.length > 0 && chosen.some((one) => this.#school(one).rally);
    const worst = several ? "The weakest" : kind?.grows ? "Health" : "Walls";
    write(this.#walls, `${worst} ${health}%${goes ? ". New units go to the mark" : ""}`);
    const queues = chosen.filter(({ finished }) => finished);
    const waiting = Math.min(...queues.map((one) => this.#school(one).queue.length));
    for (const { course, button, price, wait } of this.#row) {
      const heads = headsOf(info.unit_kinds[course.unit]);
      const why = stands ? whyNoTraining(stand, course, heads, waiting) : "not yet";
      button.classList.toggle("dear", why !== "");
      write(price, String(course.supplies));
      write(wait, why || `${course.seconds} s`);
    }
  }

  #doneBy(one: Structure, grows: boolean): string {
    if (!one.finished) return `${grows ? "Growing" : "Being built"}, ${one.health}%`;
    const who = this.#now?.info.unit_kinds[this.#school(one).queue[0] ?? -1]?.name;
    if (who) return `${label(who, 1)}, ready in ${clock(this.#leftOf(one))}`;
    return this.#row.length > 0 ? "Trains nobody" : "";
  }

  #doneByAll(chosen: readonly Structure[]): string {
    const busy = chosen.filter((one) => this.#school(one).queue.length > 0);
    if (busy.length === 0) return this.#row.length > 0 ? "They train nobody" : "";
    const waiting = busy.reduce((sum, one) => sum + this.#school(one).queue.length, 0);
    const soonest = Math.min(...busy.map((one) => this.#leftOf(one)));
    return `${waiting} in training, the next in ${clock(soonest)}`;
  }

  /** One for each building, with how many wait there. A click chooses only that one. */
  #showCells(chosen: readonly Structure[], info: BattleInfo, name: string): void {
    while (this.#cells.length < chosen.length) {
      const waiting = make("b");
      const cell: Cell = { button: makeButton("waiting one"), waiting, id: -1 };
      cell.button.addEventListener("click", () => this.choose(cell.id));
      this.#cells.push(cell);
      this.#among.append(make("li", "", cell.button));
    }
    this.#cells.forEach((cell, i) => {
      const { button, waiting } = cell;
      const one = chosen[i];
      show(button, one !== undefined);
      if (!one) return;
      if (cell.id !== one.id) {
        cell.id = one.id;
        button.replaceChildren(mark(name), waiting);
      }
      const { queue, done } = this.#school(one);
      const seconds = this.#courseOf(queue[0])?.seconds;
      const share = one.finished ? (seconds ? done / seconds : 0) : one.health / 100;
      measure(button, Math.round(100 * Math.min(1, share)));
      write(waiting, one.finished && queue.length > 0 ? String(queue.length) : "");
      button.classList.toggle("unfinished", !one.finished);
      button.classList.toggle("hurt", one.finished && one.health < 50);
      const grows = info.structures[one.kind]?.grows === true;
      const does = queue.length > 1 ? `${queue.length} in training` : this.#doneBy(one, grows);
      nameIt(button, `${label(name, 1)} ${i + 1}: ${does}. Click chooses only this one`);
    });
  }

  /** For another kind of building. */
  #furnish(kind: number, name: string): void {
    const { stand, info } = this.#now ?? {};
    if (!stand || !info) return;
    this.#kind = kind;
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
      button.addEventListener("click", ({ shiftKey }) => this.#train(course, shiftKey));
      cardFor(button, () => ({ about: "unit", kind: course.unit, alone: false }));
      return { course, button, price, wait };
    });
    this.#offers.replaceChildren(...this.#row.map(({ button }) => button));
    const how = `Right-click: where new units go. Shift: ${MANY} at once. `;
    this.#says.replaceChildren(...(this.#row.length > 0 ? [how] : []), hint("kind"), " the next");
  }

  #showQueue(queue: readonly number[], share: number, info: BattleInfo): void {
    const most = this.#now?.stand.match.most_queued ?? 0;
    while (this.#places.length < most) {
      const place = this.#places.length;
      const button = makeButton("waiting");
      button.addEventListener("click", () => this.#cancel(this.chosen[0], place));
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

  /** Each of them begins where it is ready soonest. With `many`, as many as can be paid for. */
  #train({ unit }: Course, many: boolean): void {
    const { stand, info } = this.#now ?? {};
    const course = this.#courseOf(unit);
    const kind = info?.unit_kinds[unit];
    if (!stand || !info || !course || !kind) return;
    const queues = this.chosen.filter(({ finished }) => finished);
    const { ledger, match } = stand;
    const waiting = queues.map((one) => ({
      id: one.id,
      count: this.#school(one).queue.length,
      seconds: this.#busyFor(one),
      used: this.#used.get(one.id) ?? 0,
    }));
    const paid = Math.floor(ledger.supplies / Math.max(1, course.supplies));
    const room = ledger.mostHeads - ledger.heads - ledger.coming;
    const fit = Math.floor(room / (headsOf(kind) * course.count));
    const more = Math.min(many ? MANY : 1, paid, fit);
    const to = shareOut(waiting, more, course.seconds, match.most_queued);
    if (to.length === 0) this.#use.refused();
    if (shareOut(waiting, 1, course.seconds, match.most_queued).length > 0) {
      if (fit < 1) this.#use.noRoom();
      else if (paid < 1) this.#use.tooDear(course.supplies);
    }
    for (const id of to) {
      this.#used.set(id, ++this.#orders);
      this.#use.order({ train: { structure: id, kind: kind.name } });
    }
  }

  #cancel(one: Structure | undefined, place: number): void {
    if (one) this.#use.order({ cancel_training: { structure: one.id, place } });
  }

  /** The last one of the longest queue, or the building itself while it is not finished. */
  #giveUp(chosen: readonly Structure[]): void {
    const [first] = chosen;
    const waiting = (one: Structure) => this.#school(one).queue.length;
    const longest = chosen.reduce((a, b) => (waiting(b) > waiting(a) ? b : a));
    if (chosen.length === 1 && first && !first.finished)
      this.#use.order({ abandon_structure: { structure: first.id } });
    else if (waiting(longest) > 0) this.#cancel(longest, waiting(longest) - 1);
    else this.#use.refused();
  }

  /**
   * All of the next kind of building that trains somebody, or of the one before.
   * The first kind if none is chosen. Returns false if there are none.
   */
  #next(by: 1 | -1): boolean {
    const { player } = this.#use;
    const all = this.#now?.all.filter((s) => s.owner === player && this.#trains(s)) ?? [];
    const kinds = [...new Set(all.map(({ kind }) => kind))];
    const at = kinds.indexOf(this.chosen[0]?.kind ?? -1);
    const next = kinds[at < 0 ? 0 : (at + by + kinds.length) % kinds.length];
    const like = all.find(({ kind }) => kind === next);
    if (like) this.chooseAll(like.id);
    return like !== undefined;
  }

  #key(event: KeyboardEvent): void {
    const { chosen } = this;
    const wish = keys.wish(event);
    const by = event.shiftKey ? -1 : 1;
    if (chosen.length === 0) {
      // Tab has nothing else to do then. All other keys are for somebody else.
      if (wish !== "kind" || event.repeat || !this.#use.idle() || !this.#next(by)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const offer = this.#row[KEYS.indexOf(keys.at(event) ?? "")];
    if (!offer && wish !== "kind" && wish !== "giveUp" && wish !== "away") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (offer) this.#train(offer.course, event.shiftKey);
    else if (wish === "kind") this.#next(by);
    else if (wish === "giveUp") this.#giveUp(chosen);
    else this.choose();
  }
}
