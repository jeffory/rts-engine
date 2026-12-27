/** What there is to say about a match that is over. */

import { make } from "../sight/dom.ts";
import type { Report } from "../sim/module.ts";
import { clock, label } from "../words.ts";

export type MatchReport = NonNullable<Report["skirmish"]>;

export function describeMatchEnd(
  outcome: "won" | "lost",
  { winner }: Pick<MatchReport, "winner">,
  /** The kinds of building that both stood and fell with. */
  mains: { ours: string; theirs: string },
): [title: string, how: string] {
  const fell = (whose: string, kind: string) =>
    `${whose} ${label(kind, 1).toLowerCase()} has fallen.`;
  if (outcome === "won") return ["You won the match", fell("Their", mains.theirs)];
  // Whoever falls together with the other has lost as well.
  if (winner === null) return ["Nobody won", "Both bases fell at the same moment."];
  return ["You lost the match", fell("Your", mains.ours)];
}

/** Names and figures, in the order in which they are shown. */
export function figuresOf(
  { sides }: MatchReport,
  tick: number,
  player: number,
): [name: string, value: string][] {
  const ours = sides.find((side) => side.player === player);
  return [
    ["Length", clock(Math.round(tick / 20))],
    ["Enemies killed", String(ours?.killed ?? 0)],
    ["Your losses", String(ours?.lost ?? 0)],
    ["Supplies spent", String(ours?.spent ?? 0)],
  ];
}

const [WIDE, HIGH] = [480, 60];

/** How many points a side had over time, as steps. Undefined for a match that was over at once. */
export function stepsOf(points: readonly number[], most: number): string | undefined {
  if (points.length < 2) return undefined;
  const across = WIDE / (points.length - 1);
  const at = (count: number) => (HIGH - (HIGH * count) / Math.max(1, most)).toFixed(1);
  const [first = 0, ...others] = points;
  const steps = others.map((count, i) => `H${((i + 1) * across).toFixed(1)}V${at(count)}`);
  return `M0 ${at(first)}${steps.join("")}`;
}

/** Whoever cannot see the lines gets the same in words. */
export function pointsOverTime({ sides }: MatchReport, player: number): HTMLElement | undefined {
  const most = Math.max(1, ...sides.flatMap(({ points }) => points));
  const lines = sides.flatMap(({ player: whose, points }) => {
    const path = stepsOf(points, most);
    return path ? [{ ours: whose === player, path, most: Math.max(...points) }] : [];
  });
  if (lines.length === 0) return undefined;
  const picture = make("div", "over-time");
  const drawn = lines.map(
    ({ ours, path }) => `<path class="${ours ? "ours" : "theirs"}" d="${path}"/>`,
  );
  picture.innerHTML = `<svg viewBox="-2 -3 ${WIDE + 4} ${HIGH + 6}" preserveAspectRatio="none">${drawn.join("")}</svg>`;
  const said = lines.map(({ ours, most }) => `${ours ? "You" : "They"} had up to ${most}`);
  picture.setAttribute("role", "img");
  picture.setAttribute("aria-label", `Points over time. ${said.join(". ")}`);
  const names = make(
    "p",
    "",
    "Points over time: ",
    make("span", "ours", "you"),
    " and ",
    make("span", "theirs", "the enemy"),
  );
  return make("div", "points-held", names, picture);
}
