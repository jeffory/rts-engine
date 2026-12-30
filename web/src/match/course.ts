/** How many points each side had over time, as a picture. */

import { drawing } from "../icons.ts";
import { make, show, write } from "../sight/dom.ts";
import { clock } from "../words.ts";
import type { Moment, Step } from "./report.ts";
import type { Called } from "./stand.ts";

const [WIDTH, HALF] = [1000, 60];
const TICKS_PER_SECOND = 20;
const MINUTE = 60 * TICKS_PER_SECOND;
/** Closer to each other than this, two moments would be written over each other, in percent. */
const APART = 27;

/** `d` of an area that goes up from the line of time, or down from it. */
export function areaOf(
  steps: readonly Step[],
  side: "ours" | "theirs",
  length: number,
  most: number,
): string {
  const x = (tick: number) => ((WIDTH * tick) / length).toFixed(1);
  const up = side === "ours" ? -1 : 1;
  const parts = steps.map((step) => {
    const y = ((up * HALF * step[side]) / Math.max(1, most)).toFixed(1);
    return `H${x(step.tick)}V${y}`;
  });
  return `M0 0${parts.join("")}H${WIDTH}V0Z`;
}

/** Of those that are too close together the last ones. */
export function apart<T extends Pick<Moment, "tick">>(moments: readonly T[], length: number): T[] {
  const kept: T[] = [];
  for (const moment of moments.toReversed()) {
    const next = kept[0];
    if (!next || (100 * (next.tick - moment.tick)) / length >= APART) kept.unshift(moment);
  }
  return kept;
}

/** The minutes that have their number below them: every fifth, or each one if there are few. */
export function numbered(length: number): number[] {
  const all = Array.from({ length: Math.floor(length / MINUTE) + 1 }, (_, i) => i);
  const step = all.length > 6 ? 5 : 1;
  // At the very end one would stand out over the edge.
  return all.filter((i) => i % step === 0 && (100 * i * MINUTE) / length <= 95);
}

/** Ours go up from the line of time and theirs down, so its shape says who was ahead. */
export function course(
  steps: readonly Step[],
  moments: readonly Moment[],
  /** In ticks. */
  length: number,
  /** How many points there are. */
  most: number,
  /** What both sides are called, if neither is that of the player. */
  called?: Called,
): HTMLElement {
  const lines = Array.from({ length: Math.floor(most / 2) }, (_, i) => (HALF * 2 * (i + 1)) / most);
  const minutes = Array.from({ length: Math.floor(length / MINUTE) + 1 }, (_, i) => i);
  const x = (minute: number) => ((WIDTH * minute * MINUTE) / length).toFixed(1);
  const plot = make("div", "plot");
  const picture = drawing(
    [
      ...lines.flatMap((y) => [-y, y]).map((y) => `<path class="grid" d="M0 ${y}H${WIDTH}"/>`),
      `<path class="ours" d="${areaOf(steps, "ours", length, most)}"/>`,
      `<path class="theirs" d="${areaOf(steps, "theirs", length, most)}"/>`,
      ...minutes.map((i) => {
        const high = i % 5 === 0 ? 5 : 2.5;
        return `<path class="minute" d="M${x(i)} ${-high}V${high}"/>`;
      }),
      `<path class="axis" d="M0 0H${WIDTH}"/>`,
    ].join(""),
    `0 ${-HALF - 2} ${WIDTH} ${2 * HALF + 4}`,
    "",
  );
  picture.setAttribute("preserveAspectRatio", "none");
  plot.append(picture);
  for (const { tick, words } of apart(moments, length)) {
    const share = (100 * tick) / length;
    const time = make("b", "", clock(Math.round(tick / TICKS_PER_SECOND)));
    const tag = make("span", share > 70 ? "moment left" : "moment", time, ` ${words}`);
    tag.style.left = `${share}%`;
    plot.append(tag);
  }
  const [us, them] = called ? [called.ours, called.theirs] : ["You", "they"];
  plot.append(...pointer(plot, steps, length, us, them));

  const scale = make("div", "minutes");
  for (const i of numbered(length)) {
    const words = make("span", "", i === 0 ? "0" : `${i} min`);
    words.style.left = `${(100 * i * MINUTE) / length}%`;
    scale.append(words);
  }
  const best = (side: "ours" | "theirs") => Math.max(...steps.map((step) => step[side]));
  const holder = make(
    "div",
    "course",
    make("p", "whose up", called ? `Points of the ${us}` : "Your points"),
    make("p", "whose down", called ? `Points of the ${them}` : "Their points"),
    plot,
    scale,
  );
  // Whoever cannot see it gets the same in words.
  const said = moments.map(
    ({ tick, words }) => ` ${clock(Math.round(tick / TICKS_PER_SECOND))}: ${words}.`,
  );
  holder.setAttribute("role", "img");
  holder.setAttribute(
    "aria-label",
    `Points over time. ${us} had up to ${best("ours")}, ${them} had up to ${best("theirs")}.${said.join("")}`,
  );
  return holder;
}

/** A line below the mouse, which says how it stood then. */
function pointer(
  plot: HTMLElement,
  steps: readonly Step[],
  length: number,
  us: string,
  them: string,
): HTMLElement[] {
  const [cross, tip] = [make("i", "cross"), make("p", "tip")];
  const turn = (on: boolean) => {
    show(cross, on);
    show(tip, on);
  };
  turn(false);
  plot.addEventListener("pointermove", ({ clientX }) => {
    const { left, width } = plot.getBoundingClientRect();
    const share = Math.min(1, Math.max(0, (clientX - left) / width));
    const now = steps.findLast(({ tick }) => tick <= share * length);
    turn(true);
    cross.style.left = tip.style.left = `${100 * share}%`;
    const time = clock(Math.round((share * length) / TICKS_PER_SECOND));
    write(tip, `${time}  ${us} ${now?.ours ?? 0}, ${them} ${now?.theirs ?? 0}`);
  });
  plot.addEventListener("pointerleave", () => turn(false));
  return [cross, tip];
}
