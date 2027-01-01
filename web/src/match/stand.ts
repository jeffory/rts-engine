/** A match as the player sees it: what the data says about it, and how it stands now. */

import type { Task } from "../render/building-work.ts";
import type { Ledger, PointState, School } from "../sim/ledger.ts";
import type {
  BattleInfo,
  Course,
  Match,
  MatchSide,
  Need,
  StructureKind,
  UnitKind,
} from "../sim/module.ts";
import type { Snapshot } from "../sim/snapshot.ts";
import type { Structure } from "../sim/structures.ts";
import { amount, clock, label, needed, together, within } from "../words.ts";

export interface Stand {
  match: Match;
  ours: MatchSide;
  ledger: Ledger;
  /** How many of each kind of our own structures are finished. */
  standing: ReadonlyMap<number, number>;
  /** How many units we have of the kinds that there can only be so many of. */
  few: ReadonlyMap<number, number>;
}

/** Who is there, one by one. */
type Crowd = Pick<Snapshot, "count" | "unitIds" | "kindOf" | "ownerOf">;

const NONE: ReadonlyMap<number, number> = new Map();

function fewOf({ trains }: MatchSide, player: number, crowd: Crowd | undefined) {
  const courses = trains.flatMap(({ units }) => units);
  const kinds = new Set(courses.filter(({ most }) => most !== null).map(({ unit }) => unit));
  if (kinds.size === 0 || !crowd) return NONE;
  const units = new Map<number, Set<number>>();
  for (let i = 0; i < crowd.count; i += 1) {
    const kind = crowd.kindOf(i);
    if (!kinds.has(kind) || crowd.ownerOf(i) !== player) continue;
    const all = units.get(kind) ?? new Set();
    units.set(kind, all.add(crowd.unitIds[i] ?? 0));
  }
  return new Map([...units].map(([kind, all]) => [kind, all.size]));
}

/** Undefined if this battle is no match, or if nothing is known of it yet. */
export function standOf(
  info: Pick<BattleInfo, "skirmish"> | undefined,
  newest: { ledger?: Ledger | undefined } | undefined,
  player: number,
  all: readonly Pick<Structure, "kind" | "owner" | "finished">[],
  crowd?: Crowd,
): Stand | undefined {
  const match = info?.skirmish;
  const ours = match?.sides.find((side) => side.player === player);
  const ledger = newest?.ledger;
  if (!match || !ours || !ledger) return undefined;
  const standing = new Map<number, number>();
  for (const { kind, owner, finished } of all) {
    if (owner === player && finished) standing.set(kind, (standing.get(kind) ?? 0) + 1);
  }
  return { match, ours, ledger, standing, few: fewOf(ours, player, crowd) };
}

/** The same for every side, if nobody plays one here. */
export function standsOf(
  info: Pick<BattleInfo, "skirmish"> | undefined,
  newest: { ledgers: readonly Ledger[] } | undefined,
  all: readonly Pick<Structure, "kind" | "owner" | "finished">[],
): Stand[] {
  const sides = info?.skirmish?.sides ?? [];
  return sides.flatMap(
    ({ player }, i) => standOf(info, { ledger: newest?.ledgers[i] }, player, all) ?? [],
  );
}

export type Whose = "ours" | "theirs";
/** What the two are called. */
export type Called = Readonly<Record<Whose, string>>;

const PLAYED: Called = { ours: "Ours", theirs: "Theirs" };

/** For whoever only watches, neither is theirs. The first is the one of that player. */
export function calledIn(
  { sides }: { sides: readonly Pick<MatchSide, "player" | "side">[] },
  player: number,
): Called {
  const nameOf = (first: boolean) =>
    label(sides.find((side) => (side.player === player) === first)?.side ?? "?", 1);
  return { ours: nameOf(true), theirs: nameOf(false) };
}

export interface PointView {
  name: string;
  x: number;
  z: number;
  /** In metres. */
  radius: number;
  /** For each minute. */
  income: number;
  owner: Whose | undefined;
  /** Who is taking it, how much of that is over from 0 to 1, and for how many seconds it goes on. */
  taker: Whose | undefined;
  share: number;
  left: number;
  foughtOver: boolean;
}

export function pointsOf({ match, ledger }: Stand, player: number): PointView[] {
  const whose = (owner: number | undefined): Whose | undefined =>
    owner === undefined ? undefined : owner === player ? "ours" : "theirs";
  return match.points.map(({ name, at_cm: [x, z], income }, i) => {
    const nobody: PointState = { owner: undefined, taker: undefined, held: 0, foughtOver: false };
    const { owner, taker, held, foughtOver } = ledger.points[i] ?? nobody;
    return {
      name,
      x: x / 100,
      z: z / 100,
      radius: match.radius_cm / 100,
      income,
      owner: whose(owner),
      taker: whose(taker),
      share: Math.min(1, held / match.take_s),
      left: Math.max(0, Math.ceil(match.take_s - held)),
      foughtOver,
    };
  });
}

/** What goes on at a point. Empty while nothing does. */
export function happensAt({ taker, left, foughtOver }: PointView, called = PLAYED): string {
  if (foughtOver) return "Fought over";
  return taker ? `${called[taker]} in ${left} s` : "";
}

/** What there is to say about a point besides its name. */
export function describePoint(point: PointView, called = PLAYED): string {
  const { owner, income } = point;
  const happens = happensAt(point, called);
  if (happens) return happens;
  const whose = owner ? called[owner] : "Nobody’s";
  return `${whose}, +${income} a minute`;
}

/** For how many seconds something is still too expensive. Infinity if that never ends. */
export function secondsUntil(price: number, { supplies, income }: Ledger): number {
  if (supplies >= price) return 0;
  return income > 0 ? Math.ceil(((price - supplies) * 60) / income) : Number.POSITIVE_INFINITY;
}

/** "in 0:07", as long as something is too expensive. */
export function waitFor(price: number, ledger: Ledger): string {
  const seconds = secondsUntil(price, ledger);
  if (seconds === 0) return "";
  return Number.isFinite(seconds) ? `in ${clock(seconds)}` : "too expensive";
}

/** "135 short, in 0:45", or nothing if there is enough. */
export function shortOf(price: number, ledger: Ledger): string {
  const seconds = secondsUntil(price, ledger);
  if (seconds === 0) return "";
  const missing = `${amount(price - ledger.supplies)} short`;
  return Number.isFinite(seconds) ? `${missing}, in ${clock(seconds)}` : missing;
}

/**
 * What is told of a change of the supplies while `shown` can still be read. Five
 * orders at once are one sum, but what comes back is no part of what was spent.
 */
export const toldTogether = (shown: number, change: number): number =>
  Math.sign(shown) === Math.sign(change) ? shown + change : change;

export const priceOf = ({ ours }: Stand, structure: number): number | undefined =>
  ours.builds.find((offer) => offer.structure === structure)?.supplies;

/** What has to stand before a building can be begun. */
export const needsOf = ({ ours }: Stand, structure: number): readonly Need[] =>
  ours.builds.find((offer) => offer.structure === structure)?.needs ?? [];

const missingOf = ({ standing }: Stand, needs: readonly Need[]): readonly Need[] =>
  needs.filter(({ structure, count }) => (standing.get(structure) ?? 0) < count);

/** "Needs 2 nests", or nothing if everything stands that is needed. */
export function lacks(
  stand: Stand,
  needs: readonly Need[],
  structures: readonly Pick<StructureKind, "name">[],
): string {
  const missing = missingOf(stand, needs).map(({ structure, count }) =>
    needed(count, structures[structure]?.name ?? "?"),
  );
  return missing.length > 0 ? `Needs ${together(missing)}` : "";
}

const NO_COURSES: readonly Course[] = [];

/** What a kind of building trains. */
export const coursesOf = ({ ours }: Stand, structure: number): readonly Course[] =>
  ours.trains.find((school) => school.structure === structure)?.units ?? NO_COURSES;

/** What goes on in our buildings, for what moves in them. */
export function tasksOf(
  stand: Stand,
  all: readonly Pick<Structure, "id" | "kind">[],
): Map<number, Task> {
  const tasks = new Map<number, Task>();
  for (const { structure, queue, done } of stand.ledger.schools) {
    const kind = all.find(({ id }) => id === structure)?.kind;
    const course = coursesOf(stand, kind ?? -1).find(({ unit }) => unit === queue[0]);
    if (course) tasks.set(structure, { busy: true, left: course.seconds - done, broken: false });
  }
  return tasks;
}

/** What a building trains now, and where it sends them. */
export const schoolOf = ({ ledger }: Stand, id: number): School | undefined =>
  ledger.schools.find(({ structure }) => structure === id);

/** Where new units go, by its name if that is at a point. */
export function whereTo(
  { match }: Pick<Stand, "match">,
  { x, z }: { x: number; z: number },
): string {
  const near = match.points.find(
    ({ at_cm: [px, pz] }) => Math.hypot(100 * x - px, 100 * z - pz) <= match.radius_cm,
  );
  return near ? within(near.name) : "the mark";
}

/** How many places in the army one of them takes. The ammunition drone counts as well. */
export const headsOf = (kind: Pick<UnitKind, "members" | "companion"> | undefined): number =>
  (kind?.members ?? 1) + (kind?.companion == null ? 0 : 1);

/** Whether not even the smallest that this side trains has a place any more. */
export function armyIsFull(
  { ours, ledger }: Stand,
  kinds: readonly Pick<UnitKind, "members" | "companion">[],
): boolean {
  const all = ours.trains.flatMap(({ units }) => units);
  const smallest = Math.min(...all.map(({ unit, count }) => headsOf(kinds[unit]) * count));
  const room = ledger.mostHeads - ledger.heads - ledger.coming;
  return room < (all.length > 0 ? smallest : 1);
}

/** Why somebody cannot be trained at the moment. */
export type Refusal = "unfinished" | "needs" | "most" | "queue" | "army" | "price";

/** How often we can still train a kind before we have as many as we can have, with those
 *  that wait anywhere. */
export function leftToTrain({ few, ledger }: Stand, { unit, count, most }: Course): number {
  if (most === null) return Number.POSITIVE_INFINITY;
  const waiting = ledger.schools.flatMap(({ queue }) => queue).filter((kind) => kind === unit);
  return Math.max(0, Math.floor((most - (few.get(unit) ?? 0)) / count) - waiting.length);
}

/** Undefined if they can. */
export function whyNoTraining(
  stand: Stand,
  course: Course,
  members: number,
  waiting: number,
): Refusal | undefined {
  const { ledger, match } = stand;
  const { supplies, count, needs } = course;
  if (missingOf(stand, needs).length > 0) return "needs";
  if (leftToTrain(stand, course) < 1) return "most";
  if (waiting >= match.most_queued) return "queue";
  if (ledger.heads + ledger.coming + members * count > ledger.mostHeads) return "army";
  return ledger.supplies < supplies ? "price" : undefined;
}
