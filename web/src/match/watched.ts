/**
 * What there is to say about a match that is over when the computer has played
 * both sides. Whoever watched it has none, so everything is told by its name.
 */

import { amount, label } from "../words.ts";
import { bestOf, type Deed, foughtOver, lengthOf, type MatchReport, type Names } from "./report.ts";

type Side = MatchReport["sides"][number];

const nameOf = ({ side }: Pick<Side, "side">): string => label(side, 1);

/** `first` is the player to whom `ours` belongs in the names. */
export function describeWatchedEnd(
  { winner, sides }: Pick<MatchReport, "winner" | "sides">,
  first: number,
  { ours, theirs }: Pick<Names, "ours" | "theirs">,
): [title: string, how: string] {
  const won = sides.find(({ player }) => player === winner);
  const lost = sides.find(({ player }) => player !== winner);
  if (!won || !lost) return ["Nobody won", "Both bases fell at the same moment."];
  const main = label(lost.player === first ? ours : theirs, 1).toLowerCase();
  return [`The ${nameOf(won)} won`, `The ${main} of the ${nameOf(lost)} has fallen.`];
}

/** Names and figures, in the order in which they are shown. */
export function figuresOfBoth(
  { sides }: Pick<MatchReport, "sides">,
  tick: number,
): [name: string, value: string][] {
  const each = (what: "lost" | "spent") =>
    sides.map((side): [string, string] => [`${nameOf(side)} ${what}`, amount(side[what])]);
  return [["Length", lengthOf(tick)], ...each("lost"), ...each("spent")];
}

/** The best of each side, and where they fought most. */
export function deedsOfBoth(
  report: Pick<MatchReport, "sides" | "taken">,
  { points }: Pick<Names, "points">,
): Deed[] {
  const best = report.sides.map((side) => bestOf(side, `Best of the ${nameOf(side)}`));
  return [...best, foughtOver(report, points)].filter((deed) => deed !== undefined);
}
