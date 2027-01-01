/**
 * What the cards say about kinds of units. It is put into words here, but all of
 * it comes from the simulation: who does well against whom is worked out in
 * `crates/sim/src/merit.rs`. So a new kind needs nothing but its data.
 */

import { metIn, selectable } from "../sim/kinds.ts";
import type { BattleInfo, Catch, Target, UnitKind } from "../sim/module.ts";
import type { Harm } from "../sim/outlook.ts";
import { label, together } from "../words.ts";

export type Known = Pick<
  BattleInfo,
  "unit_kinds" | "weapons" | "structures" | "targets" | "levels" | "skirmish" | "may_lay"
>;

/** The silhouette of a kind, or one that stands for many. */
export type Picture = { kind: string } | "soldier" | "structure";

/** Somebody on a card. */
export interface Seen {
  name: string;
  /** What it takes. */
  note: string;
  picture: Picture;
}

export interface Row {
  level: Harm | "beware" | "alarm";
  says: string;
  all: Seen[];
}

/** Distances are in metres. */
export interface Reach {
  from: number;
  to: number;
  /** "8 rifles" */
  words: string;
}

export interface Facts {
  about: string;
  reaches: Reach[];
  sees: number;
  /** What the player has to know to use it. */
  notes: string[];
}

/** No card names more than this many dangers. */
const FEW = 3;
const SAYS: readonly [Harm, string][] = [
  ["well", "Strong against"],
  ["little", "Weak against"],
  ["nothing", "Useless against"],
];
const CATCHES: Readonly<Record<Catch, string>> = {
  only_side: "only from the side",
  only_back: "only from behind",
  better_side: "better from the side",
  better_back: "better from behind",
  up_close: "only up close",
};

/** "machine guns" */
function plural(name: string, count: number): string {
  const words = name.replaceAll("_", " ");
  return count === 1 || words.endsWith("s") ? words : `${words}s`;
}

const tenths = (number: number): number => Math.round(number * 10) / 10;

function armourIn(armour: UnitKind["armour"]): string[] {
  const [front, side, back] = armour;
  if (front === 0) return [];
  if (side === front && back === front) return [`Armour ${front} on all sides`];
  return [`Armour ${front} in front, ${side} at the sides, ${back} at the back`];
}

export function factsOf(kind: number, { unit_kinds, weapons }: Known): Facts {
  const unit = unit_kinds[kind];
  if (!unit) return { about: "", reaches: [], sees: 0, notes: [] };
  const carried = unit.weapons.flatMap(([id, count]) => {
    const weapon = weapons[id];
    return weapon ? [{ weapon, count }] : [];
  });
  const reaches = carried.map(({ weapon: { name, range_cm, min_range_cm }, count }) => ({
    from: min_range_cm / 100,
    to: tenths(range_cm / 100),
    // That a vehicle has only the one goes without saying.
    words: unit.members === 1 ? plural(name, 1) : `${count} ${plural(name, count)}`,
  }));
  const notes: string[] = [];
  const [first] = carried;
  if (first) {
    const { setup_ms, arc_deg, lobs, melee, range_cm } = first.weapon;
    const arc = arc_deg < 360 ? `, then covers ${arc_deg}°` : "";
    if (setup_ms > 0)
      notes.push(`Takes ${tenths(setup_ms / 1000)} s to set up after every move${arc}`);
    const along = unit_kinds[unit.companion ?? -1];
    if (along && unit.unfed_reload_percent > 100) {
      const [times, it] = [unit.unfed_reload_percent / 100, label(along.name, 1).toLowerCase()];
      notes.push(`Takes ${tenths(times)} times as long to reload without its ${it}`);
    }
    if (lobs && unit.movement === "fly") notes.push("Has to be right above whoever it attacks");
    else if (lobs) notes.push("Fires over walls at whatever others see");
    else if (range_cm > unit.sees_m * 100) {
      notes.push("Shoots further than it sees, so others have to spot for it");
    }
    const [, second] = carried;
    if (melee && second) {
      const [cuts, fires] = [first, second].map(({ weapon }) => plural(weapon.name, 1));
      notes.push(
        `Has to be right beside whoever its ${cuts} is for. Its ${fires} fires on the way`,
      );
    } else if (melee) notes.push("Has to be right beside whoever it attacks");
  }
  if (unit.grenades) {
    const { range_cm, wait_s } = unit.grenades;
    notes.push(`Throws a grenade up to ${tenths(range_cm / 100)} m, one every ${wait_s} s`);
  }
  if (unit.charges_cm > 0) {
    const first = unit.picks_harmless ? ", first those who can hardly hurt it" : "";
    notes.push(`Goes after whoever comes within ${tenths(unit.charges_cm / 100)} m${first}`);
  }
  if (unit.assault_percent > 0) {
    const [odds, low] = [unit.assault_percent / 100, unit.assault_low_percent];
    notes.push(
      `Charges into the trench that it attacks once there are ${odds} for each defender. ` +
        `Those under heavy fire count ${low} %`,
    );
  }
  notes.push(...armourIn(unit.armour));
  return { about: unit.about, reaches, sees: unit.sees_m, notes };
}

const kindSeen = (name: string, note = ""): Seen => ({
  name: label(name, 2),
  note,
  picture: { kind: name },
});

/** All who take cover are "Soldiers", as long as they can take the same. */
function namesOf({ kinds, structure }: Target, known: Known, note: string): Seen[] {
  const { unit_kinds, structures } = known;
  const met = metIn(known);
  if (structure !== null) {
    const name = label(structures[structure]?.name ?? "?", 2);
    return met.structure(structure) ? [{ name, note, picture: "structure" }] : [];
  }
  const ones = kinds.filter(met.unit);
  const coverers = selectable(unit_kinds).filter(
    (kind) => kind.uses_cover && met.unit(unit_kinds.indexOf(kind)),
  );
  if (coverers.length === ones.length && unit_kinds[ones[0] ?? -1]?.uses_cover) {
    return [{ name: "Soldiers", note, picture: "soldier" }];
  }
  return seen(ones, known, note);
}

/** Those who do that much to a kind, the quickest first. */
function against(kind: number, effect: Harm, { targets }: Known): number[] {
  const target = targets.find(({ kinds }) => kinds.includes(kind));
  return (target?.by ?? []).filter((one) => one.effect === effect).map((one) => one.kind);
}

const seen = (kinds: readonly number[], { unit_kinds }: Known, note = ""): Seen[] =>
  kinds.map((kind) => kindSeen(unit_kinds[kind]?.name ?? "?", note));

/** Whom a kind is good against, and who is good against it, out of those whom it can meet. */
export function rowsOf(kind: number, known: Known): Row[] {
  const rows = SAYS.map(([level, says]): Row => {
    const all = known.targets.flatMap((target) => {
      const merit = target.by.find((one) => one.kind === kind);
      if (merit?.effect !== level) return [];
      return namesOf(target, known, merit.catch ? CATCHES[merit.catch] : "");
    });
    return { level, says, all };
  });
  const quickest = against(kind, "well", known).filter(metIn(known).unit).slice(0, FEW);
  rows.push({ level: "beware", says: "Beware of", all: seen(quickest, known) });
  return rows.filter(({ all }) => all.length > 0);
}

/** Whom a building is good against that shoots by itself. */
export function gunRows(structure: number, known: Known): Row[] {
  const { harms = [] } = known.structures[structure]?.gun ?? {};
  const rows = SAYS.map(([level, says]): Row => {
    const hurt = known.targets.filter((_, i) => harms[i] === level);
    return { level, says, all: hurt.flatMap((target) => namesOf(target, known, "")) };
  });
  return rows.filter(({ all }) => all.length > 0);
}

/** For an enemy: which of the player's own kinds are any good against it. */
export function answersTo(kind: number, mine: ReadonlySet<number>, known: Known): Row[] {
  const ours = (effect: Harm) => against(kind, effect, known).filter((one) => mine.has(one));
  // All of them: whoever is left out would seem to be no good.
  const [good, bad] = [ours("well"), ours("nothing")];
  const rows: Row[] = [
    { level: good.length > 0 ? "well" : "alarm", says: "Stopped by", all: seen(good, known) },
  ];
  if (bad.length > 0) rows.push({ level: "nothing", says: "Useless", all: seen(bad, known) });
  return rows;
}

/** For those who cannot carry out an order. */
export function whoCan(kinds: readonly Pick<UnitKind, "name">[]): string {
  if (kinds.length === 0) return "Nobody can do this";
  return `Only ${together(kinds.map(({ name }) => label(name, 2).toLowerCase()))} can do this`;
}
