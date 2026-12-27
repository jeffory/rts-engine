/** What the player was told, for how long it is shown, and where the key leads. */

import type { Place } from "../works.ts";
import { type AlertKind, type Member, NEAR_M, type News } from "./lookout.ts";

export interface Alert extends Place {
  /** Goes up from one to the next. */
  id: number;
  kind: AlertKind;
  units: readonly Member[];
  structure: number | undefined;
  /** The kind of that building. */
  built: number | undefined;
  percent: number | undefined;
  place: string | undefined;
  /** Seconds since it was told, and for how many more its line is there. */
  age: number;
  left: number;
  /** For how many seconds its place was on the screen. */
  seen: number;
}

/** These must not be missed. */
const GRAVE: ReadonlySet<AlertKind> = new Set([
  "lost",
  "bunker",
  "fallen",
  "post",
  "raid",
  "point-losing",
]);
/** The units that these are about are still there, and the place goes along with them. */
const FOLLOWS: ReadonlySet<AlertKind> = new Set(["attack", "help", "work", "better"]);
/** How many seconds a line is there. */
const [SHOWN, SHOWN_GRAVE] = [8, 16];
/** Whoever has looked at the place for so long knows about it. */
const SEEN = 1;
const MOST_SHOWN = 3;
const MOST_KEPT = 10;

const near = (a: Place, b: Place): boolean => Math.hypot(a.x - b.x, a.z - b.z) <= NEAR_M;

export const isGrave = (kind: AlertKind): boolean => GRAVE.has(kind);

export class AlertLog {
  /** The last one first. */
  #all: Alert[] = [];
  #id = 0;
  /** The one that the player went to last. */
  #visited: Alert | undefined;

  get all(): readonly Alert[] {
    return this.#all;
  }

  /** Those that have a line, the last one at the end. */
  get shown(): readonly Alert[] {
    const shown = this.#all.filter(({ left }) => left > 0);
    const grave = shown.filter(({ kind }) => GRAVE.has(kind));
    const others = shown.filter(({ kind }) => !GRAVE.has(kind));
    return [...grave, ...others].slice(0, MOST_SHOWN).sort((a, b) => a.id - b.id);
  }

  /**
   * Where the key leads: to the last one, then to the ones before, and round
   * again. It never leads to the place where the player has just been.
   */
  get next(): Alert | undefined {
    const from = this.#visited;
    if (!from) return this.#all[0];
    return this.#all.find((alert) => alert.id < from.id && !near(alert, from)) ?? this.#all[0];
  }

  visit(alert: Alert): void {
    this.#visited = alert;
  }

  /** For a new battle. */
  clear(): void {
    this.#all = [];
    this.#visited = undefined;
  }

  /** Returns false if it only adds to a line that is there. */
  add({ kind, x, z, units, joins, structure, built, percent, place }: News): boolean {
    const left = GRAVE.has(kind) ? SHOWN_GRAVE : SHOWN;
    const same = this.#all.find(
      (alert) =>
        alert.kind === kind &&
        alert.left > 0 &&
        alert.structure === structure &&
        near(alert, { x, z }),
    );
    if (same) {
      const known = new Set(same.units.map(({ unit }) => unit));
      same.units = [...same.units, ...units.filter(({ unit }) => !known.has(unit))];
      if (!joins) Object.assign(same, { x, z, left });
      return false;
    }
    if (joins) return false;
    if (kind === "fallen") this.#all = this.#all.filter((alert) => alert.structure !== structure);
    const id = ++this.#id;
    const about = { kind, x, z, units, structure, built, percent, place };
    this.#all.unshift({ id, ...about, age: 0, left, seen: 0 });
    this.#all.length = Math.min(this.#all.length, MOST_KEPT);
    this.#visited = undefined;
    return true;
  }

  /** `seconds` are real ones. `at` says where a unit is, if it is still there. */
  pass(
    seconds: number,
    paused: boolean,
    sees: (x: number, z: number) => boolean,
    at: (unit: number) => Place | undefined,
  ): void {
    this.#all = this.#all.filter((alert) => !FOLLOWS.has(alert.kind) || follow(alert, at));
    for (const alert of this.#all) {
      alert.age += seconds;
      if (alert.left <= 0) continue;
      if (!paused) alert.left -= seconds;
      if (sees(alert.x, alert.z)) alert.seen += seconds;
      if (alert.seen >= SEEN) alert.left = 0;
    }
  }
}

/** Returns false if nobody is left that it was about. */
function follow(alert: Alert, at: (unit: number) => Place | undefined): boolean {
  const places = alert.units.flatMap((member) => {
    const place = at(member.unit);
    return place ? [{ member, place }] : [];
  });
  if (places.length === 0) return false;
  if (places.length < alert.units.length) alert.units = places.map(({ member }) => member);
  alert.x = places.reduce((sum, { place }) => sum + place.x, 0) / places.length;
  alert.z = places.reduce((sum, { place }) => sum + place.z, 0) / places.length;
  return true;
}
