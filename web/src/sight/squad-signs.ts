/** Small signs above units of ours that fall back, charge or get new people, and words on the ground. */

import { type IconName, icon } from "../icons.ts";
import type { Frame } from "../sim/interpolator.ts";
import { make, measure, show, write } from "./dom.ts";
import { apart } from "./level-words.ts";

/** Above the ground, so that it is over the bar with the health. */
const UP_M = 3.6;

/** What there is to say about a unit. */
export interface SquadSign {
  unit: number;
  picture: IconName;
  words: string;
  /** How far that is. Without it there is no bar. */
  percent?: number;
}

/** Words at a place on the ground. */
export interface PlaceWords {
  x: number;
  z: number;
  words: string;
}

type OnPage = (x: number, z: number, up?: number) => { x: number; y: number } | undefined;

interface Shown {
  element: HTMLElement;
  picture: HTMLElement;
  words: HTMLElement;
  bar: HTMLElement;
  /** What it was last made from. */
  sign: SquadSign | undefined;
  width: number;
  height: number;
}

export class SquadSigns {
  readonly element = make("div");
  readonly #units = new Map<number, Shown>();
  readonly #places = [make("p", "place-words"), make("p", "place-words")] as const;

  constructor() {
    this.element.id = "squad-signs";
    for (const place of this.#places) place.hidden = true;
    this.element.append(...this.#places);
  }

  /** What is said about units now, for tests. */
  get shown(): SquadSign[] {
    return [...this.#units.values()].flatMap(({ sign }) => sign ?? []);
  }

  /** The words at the places, of those that are on the page. */
  get placed(): string[] {
    return this.#places.filter(({ hidden }) => !hidden).map(({ textContent }) => textContent ?? "");
  }

  /** Call once per drawn frame, after the camera has moved. */
  frame(
    signs: readonly SquadSign[],
    places: readonly PlaceWords[],
    frame: Frame,
    onPage: OnPage,
  ): void {
    this.#places.forEach((element, i) => {
      const place = places[i];
      const at = place && onPage(place.x, place.z);
      show(element, at !== undefined);
      if (!at || !place) return;
      write(element, place.words);
      element.style.transform = `translate(${at.x}px, ${at.y}px)`;
    });
    if (signs.length === 0 && this.#units.size === 0) return;
    const middles = middlesOf(new Set(signs.map(({ unit }) => unit)), frame);
    const seen: (Shown & { x: number; y: number })[] = [];
    for (const [unit, { element }] of this.#units) {
      if (signs.some((sign) => sign.unit === unit)) continue;
      element.remove();
      this.#units.delete(unit);
    }
    for (const sign of signs) {
      const middle = middles.get(sign.unit);
      const at = middle && onPage(middle.x, middle.z, UP_M);
      const shown = this.#units.get(sign.unit) ?? this.#add(sign.unit);
      show(shown.element, at !== undefined);
      if (!at) continue;
      if (this.#fill(shown, sign)) {
        [shown.width, shown.height] = [shown.element.offsetWidth, shown.element.offsetHeight];
      }
      seen.push({ ...shown, ...at });
    }
    const heights = apart(seen);
    seen.forEach(({ element, x, y }, i) => {
      element.style.transform = `translate(${x}px, ${heights[i] ?? y}px)`;
    });
  }

  /** Returns whether its size may have changed. */
  #fill(shown: Shown, sign: SquadSign): boolean {
    const before = shown.sign;
    if (before?.picture !== sign.picture) shown.picture.replaceChildren(icon(sign.picture));
    write(shown.words, sign.words);
    show(shown.bar, sign.percent !== undefined);
    measure(shown.bar, sign.percent ?? 0);
    shown.sign = sign;
    return before?.picture !== sign.picture || before.words.length !== sign.words.length;
  }

  #add(unit: number): Shown {
    const [picture, words, bar] = [make("span"), make("b"), make("i")];
    const element = make("p", "squad-sign", make("span", "", picture, words, bar));
    this.element.append(element);
    const shown: Shown = {
      ...{ element, picture, words, bar },
      ...{ sign: undefined, width: 0, height: 0 },
    };
    this.#units.set(unit, shown);
    return shown;
  }
}

/** Where some units are drawn. Those of whom nobody is left are missing. */
export function middlesOf(
  units: ReadonlySet<number>,
  { count, unitIds, x, z }: Pick<Frame, "count" | "unitIds" | "x" | "z">,
): Map<number, { x: number; z: number }> {
  const sums = new Map<number, { x: number; z: number; count: number }>();
  for (let i = 0; i < count; i++) {
    const unit = unitIds[i] ?? -1;
    if (!units.has(unit)) continue;
    const sum = sums.get(unit) ?? { x: 0, z: 0, count: 0 };
    sums.set(unit, sum);
    sum.x += x[i] ?? 0;
    sum.z += z[i] ?? 0;
    sum.count++;
  }
  for (const sum of sums.values()) {
    sum.x /= sum.count;
    sum.z /= sum.count;
  }
  return sums;
}
