/** How the experience of units is written and drawn. */

import { type IconName, icon } from "../icons.ts";
import type { Level, MatchSide } from "../sim/module.ts";
import type { Learned } from "../sim/snapshot.ts";
import { explain, make, measure, show, write } from "./dom.ts";

/** Beside the bar above a unit, for each of the levels. */
export const RANK_SIGNS: readonly IconName[] = ["stripes1", "stripes2"];
/** From here on it is "much" more often. */
const MUCH = 135;

export const signOf = (level: number): IconName | undefined => RANK_SIGNS[level - 1];

/** The one that a unit has reached, or undefined for beginners. */
export const levelIn = (learned: Learned | undefined, levels: readonly Level[]) =>
  levels[(learned?.level ?? 0) - 1];

export function gainsOf(level: Level | undefined): string {
  if (!level) return "";
  const { hit_percent, shrugs_off_percent = 0 } = level;
  const hits = hit_percent > 100 ? `Hits ${hit_percent < MUCH ? "" : "much "}more often` : "";
  const tough = shrugs_off_percent > 0 ? `Shrugs off ${shrugs_off_percent}% of hits` : "";
  return hits && tough ? `${tough}, ${hits.toLowerCase()}` : tough || hits;
}

/** How a whole side comes to that, in one sentence. */
export function sharedLesson({ side, learns }: MatchSide): string {
  const [first, ...others] = learns ?? [];
  if (!first) return "";
  const gains = [first, ...others].map((level) => gainsOf(level).toLowerCase());
  const then = gains.length > 1 ? `, and in the end ${gains.at(-1)}` : "";
  return `The whole ${side} learns from what each one lives through in fights, also after its death: it ${gains[0]}${then}`;
}

const time = (seconds: number): string =>
  seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;

/** How units come to that, in one sentence. */
export function lessonOf([first, ...others]: readonly Level[]): string {
  if (!first) return "";
  const more = others.map((level) => {
    const gains = gainsOf(level).replace("Hits ", "");
    return `, and ${gains} after ${time(level.after_s)}`;
  });
  return `${gainsOf(first)} after ${time(first.after_s)} in fights${more.join("")}`;
}

/** The stripes of a unit. */
export class RankMark {
  readonly #stripes = make("span", "stripes");
  readonly #count = make("span", "bearers");
  readonly element = make("span", "rank", this.#stripes, this.#count);
  #shown = "0";

  constructor() {
    show(this.element, false);
  }

  /**
   * `count` is how many of several units have them, or 0 if all do. If there is a
   * level `above`, its stripe fills up below the others.
   */
  update(learned: Learned | undefined, count = 0, above = false): void {
    const { level = 0, percent = 0 } = learned ?? {};
    if (above) measure(this.element, percent);
    write(this.#count, count > 0 ? `×${count}` : "");
    const shown = above ? `${level} and more` : String(level);
    if (shown === this.#shown) return;
    this.#shown = shown;
    show(this.element, level > 0 || above);
    const stripes = Array.from({ length: level }, () => make("i", "", icon("stripes1")));
    if (above) stripes.push(make("i", "next", icon("stripes1"), icon("stripes1")));
    this.#stripes.replaceChildren(...stripes);
  }
}

/** The same with the word for it, and what it is good for, for the only selected unit. */
export class RankLine {
  readonly #mark = new RankMark();
  readonly #word = make("span");
  readonly element = make("p", "rank-line", this.#word, this.#mark.element);
  readonly gains = make("p", "gains");

  update(learned: Learned | undefined, levels: readonly Level[]): void {
    const level = levelIn(learned, levels);
    show(this.element, level !== undefined);
    show(this.gains, level !== undefined);
    if (!learned || !level) return;
    const next = levels[learned.level];
    this.#mark.update(learned, 0, next !== undefined);
    write(this.#word, level.name);
    write(this.gains, gainsOf(level));
    explain(this.element, next ? `${learned.percent}% of the way to ${next.name}` : "");
  }
}
