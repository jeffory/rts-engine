/** What there is to say about a match that is over. Knows nothing about the page. */

import type { Report } from "../sim/module.ts";
import { amount, areOrIs, clock, label, one, within } from "../words.ts";

export type MatchReport = NonNullable<Report["skirmish"]>;
export type Outcome = "won" | "lost";

/** What the things in a report are called. */
export interface Names {
  /** The kinds of building that both stood and fell with. */
  ours: string;
  theirs: string;
  points: readonly string[];
}

const TICKS_PER_SECOND = 20;
const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);
const at = (tick: number): string => clock(Math.round(tick / TICKS_PER_SECOND));
export const lengthOf = at;

export function describeMatchEnd(
  outcome: Outcome,
  { winner }: Pick<MatchReport, "winner">,
  names: Pick<Names, "ours" | "theirs">,
): [title: string, how: string] {
  const fell = (whose: string, kind: string) =>
    `${whose} ${label(kind, 1).toLowerCase()} has fallen.`;
  if (outcome === "won") return ["You won", fell("Their", names.theirs)];
  // Whoever falls together with the other has lost as well.
  if (winner === null) return ["Nobody won", "Both bases fell at the same moment."];
  return ["You lost", fell("Your", names.ours)];
}

/** Names and figures, in the order in which they are shown. */
export function figuresOf(
  outcome: Outcome,
  { sides }: Pick<MatchReport, "sides">,
  tick: number,
  player: number,
): [name: string, value: string][] {
  const ours = sides.find((side) => side.player === player);
  const figures: [string, string][] = [
    ["Length", at(tick)],
    ["Enemies killed", amount(ours?.killed ?? 0)],
    ["Your losses", amount(ours?.lost ?? 0)],
    ["Supplies spent", amount(ours?.spent ?? 0)],
  ];
  if (outcome === "lost") figures.push(["Supplies never spent", amount(ours?.supplies ?? 0)]);
  return figures;
}

/** How many points each side has from a moment on. */
export interface Step {
  tick: number;
  ours: number;
  theirs: number;
}

export function courseOf({ taken }: Pick<MatchReport, "taken">, player: number): Step[] {
  const owners = new Map<number, number | null>();
  const steps: Step[] = [{ tick: 0, ours: 0, theirs: 0 }];
  for (const { tick, point, owner } of taken) {
    owners.set(point, owner);
    const all = [...owners.values()].filter((owner) => owner !== null);
    const ours = all.filter((owner) => owner === player).length;
    if (steps.at(-1)?.tick === tick) steps.pop();
    steps.push({ tick, ours, theirs: all.length - ours });
  }
  return steps;
}

/** What happened when, for the scale of time. */
export interface Moment {
  tick: number;
  words: string;
}

/** The time when it turned round, and what it was like before that. */
export function momentsOf(
  outcome: Outcome,
  report: Pick<MatchReport, "taken">,
  player: number,
  names: Pick<Names, "points">,
): Moment[] {
  const steps = courseOf(report, player);
  const lead = ({ ours, theirs }: Step) => ours - theirs;
  const [good, bad] = outcome === "won" ? [1, -1] : [-1, 1];
  // From here on whoever won had more points until the end.
  const before = steps.findLastIndex((step) => good * lead(step) <= 0);
  const turn = steps[before + 1];
  // In the first seconds everybody has nothing, which is not worth a word.
  const since = steps.slice(
    Math.max(
      0,
      steps.findIndex(({ ours }) => ours > 0),
    ),
  );
  const best = since.reduce((a, b) => (bad * lead(b) >= bad * lead(a) ? b : a));
  const moments: Moment[] = [];
  if (bad * lead(best) > 0) {
    const words = outcome === "won" ? leftWith(best, report, player, names) : "You were ahead";
    moments.push({ tick: best.tick, words });
  }
  if (turn && moments.length > 0) {
    const change = report.taken.findLast(({ tick }) => tick === turn.tick);
    const place = names.points[change?.point ?? -1];
    const verb = change?.owner === player ? "You took" : "You lost";
    const had = change?.owner === player || hadBefore(report, change, player);
    if (place && had) moments.push({ tick: turn.tick, words: `${verb} ${within(place)}` });
  }
  return moments;
}

type Change = MatchReport["taken"][number];

/** Whether it was the player's until then. */
function hadBefore(
  { taken }: Pick<MatchReport, "taken">,
  change: Change | undefined,
  player: number,
): boolean {
  if (!change) return false;
  const before = taken.slice(0, taken.indexOf(change));
  return before.findLast(({ point }) => point === change.point)?.owner === player;
}

/** What the player still had at the worst moment. */
function leftWith(
  { tick, ours }: Step,
  { taken }: Pick<MatchReport, "taken">,
  player: number,
  { points }: Pick<Names, "points">,
): string {
  if (ours === 0) return "You had no point";
  const owners = new Map<number, number | null>();
  for (const change of taken) if (change.tick <= tick) owners.set(change.point, change.owner);
  const [last = -1] = [...owners].find(([, owner]) => owner === player) ?? [];
  const place = points[last];
  return ours === 1 && place ? `Only ${within(place)} was yours` : "They were ahead";
}

/** Something that is worth telling, and whose picture stands beside it. */
export interface Deed {
  picture: { unit: string } | { building: string } | "point";
  title: string;
  words: string;
}

const MOST_DEEDS = 3;
/** Below this it was close, in percent of a main building. */
const CLOSE = 75;
/** Anything shorter is nothing to be proud of. */
const HELD_TICKS = 60 * TICKS_PER_SECOND;
const OFTEN = 4;

/** The best that is known, and only things that have really happened. */
export function deedsOf(
  outcome: Outcome,
  report: Pick<MatchReport, "sides" | "taken">,
  end: number,
  player: number,
  names: Names,
): Deed[] {
  const deeds: Deed[] = [];
  const ours = report.sides.find((side) => side.player === player);
  const theirs = report.sides.find((side) => side.player !== player);
  const best = ours && bestOf(ours, "Best of all");
  if (best) deeds.push(best);
  // Of the building that has fallen everybody knows how much is left.
  const [side, kind, whose] =
    outcome === "won" ? [ours, names.ours, "your"] : [theirs, names.theirs, "their"];
  if (side && side.least_percent > 0 && side.least_percent <= CLOSE) {
    const what = `${whose} ${label(kind, 1).toLowerCase()}`;
    deeds.push({
      picture: { building: kind },
      title: outcome === "won" ? "Close" : "Nearly",
      words: `At ${at(side.least_at)} ${what} had only ${side.least_percent}% left.`,
    });
  }
  const held = longestHeld(report, end, player);
  const place = names.points[held?.point ?? -1];
  if (held && place && held.ticks >= HELD_TICKS) {
    const until = held.last ? ", until the end" : "";
    deeds.push({
      picture: "point",
      title: "Longest hold",
      words: `You held ${within(place)} for ${at(held.ticks)}${until}.`,
    });
  }
  const often = foughtOver(report, names.points);
  if (often) deeds.push(often);
  return deeds.slice(0, MOST_DEEDS);
}

/** The unit of a side that has killed the most, unless that is nothing to tell. */
export function bestOf(
  { best }: Pick<MatchReport["sides"][number], "best">,
  title: string,
): Deed | undefined {
  if (!best || best.killed <= 1) return undefined;
  const { kind, killed, stands } = best;
  const then = stands ? " and is still there" : " before it fell";
  const words = `${sentence(one({ name: kind }))} killed ${amount(killed)} enemies${then}.`;
  return { picture: { unit: kind }, title, words };
}

/** The point that was taken most often, if that was often. */
export function foughtOver(
  report: Pick<MatchReport, "taken">,
  points: readonly string[],
): Deed | undefined {
  const often = mostTaken(report);
  const there = points[often?.point ?? -1];
  if (!often || !there || often.times < OFTEN) return undefined;
  const were = areOrIs(there) === "are" ? "were" : "was";
  const words = `${sentence(within(there))} ${were} taken ${often.times} times.`;
  return { picture: "point", title: "Most fought over", words };
}

function longestHeld(
  { taken }: Pick<MatchReport, "taken">,
  end: number,
  player: number,
): { point: number; ticks: number; last: boolean } | undefined {
  const spells = taken.flatMap(({ tick, point, owner }, i) => {
    if (owner !== player) return [];
    const next = taken.slice(i + 1).find((change) => change.point === point);
    return [{ point, ticks: (next?.tick ?? end) - tick, last: !next }];
  });
  return spells.toSorted((a, b) => b.ticks - a.ticks)[0];
}

function mostTaken({
  taken,
}: Pick<MatchReport, "taken">): { point: number; times: number } | undefined {
  const times = new Map<number, number>();
  for (const { point, owner } of taken)
    if (owner !== null) times.set(point, (times.get(point) ?? 0) + 1);
  const [most] = [...times].toSorted(([, a], [, b]) => b - a);
  return most && { point: most[0], times: most[1] };
}
