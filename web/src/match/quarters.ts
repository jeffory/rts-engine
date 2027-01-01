/**
 * The building that is chosen, or several of one kind: how they are, whom they
 * train, and where they send them. It stands where selected units do, and there
 * are never both.
 */

import type { Key } from "../keys/key.ts";
import { keys } from "../keys.ts";
import { make, makeButton, measure, name as nameIt, show, write } from "../sight/dom.ts";
import { building } from "../sight/pictures.ts";
import type { Action, BattleInfo, Course } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import { structureUnder } from "../structures.ts";
import { clock, label } from "../words.ts";
import { schoolsOf, type Yard, yardOf } from "./schools.ts";
import { shareOut } from "./share-out.ts";
import {
  coursesOf,
  headsOf,
  lacks,
  leftToTrain,
  type Stand,
  waitFor,
  whereTo,
  whyNoTraining,
} from "./stand.ts";
import { atMost, Cells, Offers, Places, Tabs } from "./training.ts";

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
  /** That is because it costs this much, because the army is full, or for what it needs first. */
  tooDear(price: number): void;
  noRoom(): void;
  enough(most: string): void;
  tooEarly(lacks: string): void;
  centre(at: { x: number; z: number }): void;
}

export class Quarters {
  readonly element = make("section");
  readonly #use: QuartersUse;
  readonly #stand = makeButton("stand");
  readonly #name = make("h2");
  readonly #doing = make("p", "doing");
  readonly #places = new Places((place) => this.#cancel(this.chosen[0], place));
  /** All of them, if there are several. */
  readonly #cells = new Cells((id) => this.choose(id));
  readonly #left = make("i");
  readonly #bar = make("div", "walls", this.#left);
  readonly #walls = make("p", "count");
  readonly #rally = make("p", "rally");
  readonly #tabs = new Tabs((kind) => this.#chooseKind(kind));
  readonly #offers = new Offers(
    KEYS,
    (course, many) => this.#train(course, many),
    (course) => this.#lacks(course),
  );
  #courses: readonly Course[] = [];
  #chosen: readonly number[] = [];
  /** When each was told last to train somebody, as a number that goes up. */
  readonly #used = new Map<number, number>();
  #orders = 0;
  /** The one that the camera went to last. */
  #visited = 0;
  /** What it was last built for. */
  #furnished: { kind: number; courses: readonly Course[] } | undefined;
  #now: { stand: Stand; info: BattleInfo; all: readonly Structure[] } | undefined;

  constructor(use: QuartersUse) {
    this.#use = use;
    this.element.id = "quarters";
    this.element.hidden = true;
    this.element.setAttribute("aria-label", "Chosen building");
    const facts = make(
      "div",
      "facts",
      ...[this.#name, this.#doing, this.#places.element, this.#cells.element],
      ...[this.#bar, this.#walls, this.#rally],
    );
    this.element.append(
      make("div", "single", this.#stand, facts),
      make("div", "side", this.#tabs.element, this.#offers.element),
    );
    this.#stand.addEventListener("click", () => {
      const { chosen } = this;
      const at = chosen[this.#visited++ % Math.max(1, chosen.length)];
      if (at) this.#use.centre(at);
    });
    // Before everybody else, because these keys are for something else otherwise.
    addEventListener("keydown", (event) => this.#key(event), { capture: true });
  }

  /** Those of the player that stand now. */
  get #ours(): readonly Structure[] {
    const { player } = this.#use;
    return this.#now?.all.filter(({ owner }) => owner === player) ?? [];
  }

  /** Those of them that still stand and are ours. */
  get chosen(): readonly Structure[] {
    if (this.#chosen.length === 0) return [];
    return this.#ours.filter(({ id }) => this.#chosen.includes(id));
  }

  /** All of them have to be of one kind. */
  choose(...ids: readonly number[]): void {
    this.#chosen = ids;
    this.#visited = 0;
    this.#update();
  }

  /** Every building of the player that is of the same kind as this one, wherever it is. */
  chooseAll(like: number): void {
    const kind = this.#ours.find(({ id }) => id === like)?.kind;
    if (kind !== undefined) this.#chooseKind(kind);
  }

  #chooseKind(kind: number): void {
    this.choose(...this.#ours.filter((one) => one.kind === kind).map(({ id }) => id));
  }

  /** New units go there from now on, or nowhere if it is one of the buildings themselves. */
  rally(at: { x: number; z: number }, on: number | undefined): void {
    const { chosen } = this;
    if (chosen.length === 0) return;
    if (this.#courses.length === 0) {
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
    this.#furnish(first.kind, name);
    const trains = this.#courses.length > 0;
    const several = chosen.length > 1;
    const yards = chosen.map((one) => yardOf(stand, one));
    write(
      this.#name,
      several ? `${chosen.length} ${label(name, 2).toLowerCase()}` : label(name, 1),
    );
    write(this.#doing, several ? this.#doneByAll(yards) : this.#doneBy(first));
    show(this.#places.element, trains && !several);
    show(this.#cells.element, several);
    const [yard] = yards;
    if (several) {
      this.#cells.update(
        chosen,
        info,
        (one) => yardOf(stand, one),
        (one) => this.#says(one),
      );
    } else if (yard) {
      this.#places.update(stand.match.most_queued, yard, info, (unit) => this.#priceOf(unit));
    }
    const health = Math.min(...chosen.map(({ health }) => health));
    const queues = chosen.filter(({ finished }) => finished);
    show(this.#walls, queues.length > 0);
    measure(this.#left, several && queues.length === 0 ? 0 : health);
    write(this.#walls, `${several ? "The weakest" : kind?.grows ? "Health" : "Walls"} ${health}%`);
    show(this.#rally, trains);
    const rally = yards.find(({ rally }) => rally)?.rally;
    const mouth = rally && this.#mouthAt(rally);
    const goes = mouth ? "through the tunnel" : rally && `to ${whereTo(stand, rally)}`;
    write(this.#rally, goes ? `New units go ${goes}` : "Right-click: where new units go");
    this.#tabs.update(schoolsOf(stand, this.#ours, this.#use.player, info), first.kind, info);
    const waiting = Math.min(...queues.map((one) => yardOf(stand, one).queue.length));
    this.#offers.update(
      stand.ledger.supplies,
      (course) => {
        if (queues.length === 0) return "unfinished";
        return whyNoTraining(stand, course, headsOf(info.unit_kinds[course.unit]), waiting);
      },
      (price) => waitFor(price, stand.ledger),
    );
  }

  #priceOf(unit: number): number {
    return this.#courses.find((course) => course.unit === unit)?.supplies ?? 0;
  }

  get #mouths(): readonly Structure[] {
    const kinds = this.#now?.info.structures;
    return this.#ours.filter(({ kind, finished }) => finished && kinds?.[kind]?.tunnel);
  }

  /** Whether new units who are sent there go through a tunnel. */
  #mouthAt({ x, z }: { x: number; z: number }): boolean {
    const { info } = this.#now ?? {};
    const mouths = this.#mouths;
    const under = structureUnder(mouths, info?.structures ?? [], x, z);
    return under !== undefined && mouths.length > 1;
  }

  /** What one of them does now. */
  #doneBy(one: Structure): string {
    const { stand, info } = this.#now ?? {};
    if (!stand || !info) return "";
    const grows = info.structures[one.kind]?.grows;
    if (!one.finished) return `${grows ? "Growing" : "Being built"}, ${one.health}%`;
    const { queue, left } = yardOf(stand, one);
    const who = info.unit_kinds[queue[0] ?? -1]?.name;
    if (who) return `${label(who, 1)}, ready in ${clock(left)}`;
    if (info.structures[one.kind]?.tunnel) {
      const others = this.#mouths.length - 1;
      if (others === 0) return "Needs a second mouth";
      return others === 1 ? "Leads to the other mouth" : `Leads to ${others} other mouths`;
    }
    return this.#courses.length > 0 ? "Trains nobody" : "";
  }

  /** The same in short, next to others. */
  #says(one: Structure): string {
    const waiting = this.#now ? yardOf(this.#now.stand, one).queue.length : 0;
    return one.finished && waiting > 1 ? `${waiting} in training` : this.#doneBy(one);
  }

  #doneByAll(yards: readonly Yard[]): string {
    const busy = yards.filter(({ queue }) => queue.length > 0);
    if (busy.length === 0) return this.#courses.length > 0 ? "They train nobody" : "";
    const waiting = busy.reduce((sum, { queue }) => sum + queue.length, 0);
    const soonest = Math.min(...busy.map(({ left }) => left));
    return `${waiting} in training, the next in ${clock(soonest)}`;
  }

  /** Only if it is another kind of building than before, or if this is another match. */
  #furnish(kind: number, name: string): void {
    const { stand, info } = this.#now ?? {};
    if (!stand || !info) return;
    this.#courses = coursesOf(stand, kind);
    const before = this.#furnished;
    if (before?.kind === kind && before.courses === this.#courses) return;
    this.#furnished = { kind, courses: this.#courses };
    nameIt(this.#stand, `${label(name, 1)}: go there`);
    this.#stand.replaceChildren(building(name));
    this.#offers.furnish(this.#courses, info, MANY);
  }

  /** What has to stand before somebody can be trained, if it does not. */
  #lacks({ needs }: Course): string {
    const { stand, info } = this.#now ?? {};
    return stand && info ? lacks(stand, needs, info.structures) : "";
  }

  /** Each of them begins where it is ready soonest. With `many`, as many as can be paid for. */
  #train(course: Course, many: boolean): void {
    const { stand, info } = this.#now ?? {};
    const kind = info?.unit_kinds[course.unit];
    if (!stand || !kind) return;
    const missing = this.#lacks(course);
    if (missing) {
      this.#use.refused();
      this.#use.tooEarly(missing);
      return;
    }
    const left = leftToTrain(stand, course);
    if (left < 1) {
      this.#use.refused();
      this.#use.enough(atMost(course.most ?? 1));
      return;
    }
    const { ledger, match } = stand;
    const waiting = this.chosen
      .filter(({ finished }) => finished)
      .map((one) => {
        const { queue, busy } = yardOf(stand, one);
        const used = this.#used.get(one.id) ?? 0;
        return { id: one.id, count: queue.length, seconds: busy, used };
      });
    const share = (number: number) => shareOut(waiting, number, course.seconds, match.most_queued);
    const paid = Math.floor(ledger.supplies / Math.max(1, course.supplies));
    const room = ledger.mostHeads - ledger.heads - ledger.coming;
    const fit = Math.floor(room / (headsOf(kind) * course.count));
    const to = share(Math.min(many ? MANY : 1, paid, fit, left));
    if (to.length === 0) {
      this.#use.refused();
      // With all queues full, neither would help.
      if (share(1).length === 0) return;
      if (fit < 1) this.#use.noRoom();
      else this.#use.tooDear(course.supplies);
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
    const { stand } = this.#now ?? {};
    const [first] = chosen;
    const waiting = (one: Structure) => (stand ? yardOf(stand, one).queue.length : 0);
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
    const { stand, info } = this.#now ?? {};
    const all = stand && info ? schoolsOf(stand, this.#ours, this.#use.player, info) : [];
    const kind = this.chosen[0]?.kind;
    const at = all.findIndex((school) => school.kind === kind);
    const next = all[at < 0 ? 0 : (at + by + all.length) % all.length];
    if (next) this.#chooseKind(next.kind);
    return next !== undefined;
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
    const course = this.#courses[KEYS.indexOf(keys.at(event) ?? "")];
    if (!course && wish !== "kind" && wish !== "giveUp" && wish !== "away") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (course) this.#train(course, event.shiftKey);
    else if (wish === "kind") this.#next(by);
    else if (wish === "giveUp") this.#giveUp(chosen);
    else this.choose();
  }
}
