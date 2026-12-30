/** What a building is, for whoever points at it while choosing what to build. */

import { laidAs } from "../line-works.ts";
import { make } from "../sight/dom.ts";
import { building } from "../sight/pictures.ts";
import { ownKinds } from "../sim/kinds.ts";
import type { BattleInfo, MatchSide, StructureKind, UnitKind, WeaponKind } from "../sim/module.ts";
import { label, one, together } from "../words.ts";
import { gunRows, type Known } from "./knowledge.ts";
import { rowOf } from "./unit-card.ts";

type Builder = Pick<UnitKind, "can_build" | "members"> &
  Partial<Pick<UnitKind, "name" | "used_up" | "digs_tunnels">>;

/** "25 s for a squad of engineers" */
export function timeFor(
  {
    build_s,
    grows,
    tunnel = false,
  }: Pick<StructureKind, "build_s" | "grows"> & Partial<Pick<StructureKind, "tunnel">>,
  units: readonly Builder[],
): string {
  if (tunnel) {
    const { name = "?" } = units.find(({ digs_tunnels }) => digs_tunnels) ?? {};
    return `Only ${one({ name })} digs it, in ${build_s} s.`;
  }
  if (grows) {
    const { name = "?" } = units.find(({ used_up }) => used_up) ?? {};
    const who = one({ name });
    const begins = `${who.charAt(0).toUpperCase()}${who.slice(1)} turns into it.`;
    return `${begins} It grows by itself in ${build_s} s.`;
  }
  const squad = units.find(({ can_build }) => can_build)?.members ?? 1;
  return `${Math.ceil(build_s / squad)} s for a squad of engineers`;
}

/** What it does in this battle, unless its picture says it all. */
export function useOf(
  kind: number,
  {
    structures,
    unit_kinds,
    skirmish,
  }: Pick<BattleInfo, "structures" | "unit_kinds"> & { skirmish: { sides: MatchSide[] } | null },
): string {
  const ours = skirmish?.sides.find(({ computer }) => !computer);
  const trained = ours?.trains.find(({ structure }) => structure === kind)?.units ?? [];
  const names = trained.map(({ unit }) => label(unit_kinds[unit]?.name ?? "?", 2).toLowerCase());
  if (names.length > 0) return `Trains ${together(names)}.`;
  // Nobody can go into it, and nothing else has a use yet.
  const { ports = [], gun, tunnel = false } = structures[kind] ?? {};
  if (tunnel) return "";
  return ports.length === 0 && !gun ? "So far it only stands in the way." : "";
}

/** What it shoots with, if nobody has to be in it for that. */
export function shotsOf(
  { gun, grows }: Pick<StructureKind, "gun" | "grows">,
  weapons: readonly Pick<WeaponKind, "name" | "range_cm">[],
): string {
  const weapon = weapons[gun?.weapon ?? -1];
  if (!weapon) return "";
  const what = weapon.name.replaceAll("_", " ");
  const ready = grows ? "grown" : "finished";
  return `Shoots ${what} up to ${weapon.range_cm / 100} m by itself, once it is ${ready}.`;
}

/** `lacks` says what has to stand before it can be built, if it does not. */
export function buildingCard(name: string, known: Known, lacks = ""): HTMLElement {
  const at = known.structures.findIndex((some) => some.name === name);
  const kind = known.structures[at];
  const card = make("div", "card building-card", building(name), make("h3", "", label(name, 1)));
  if (lacks) card.append(make("p", "lacks", `${lacks} first.`));
  const laid = laidAs(name)?.card;
  if (laid) card.append(make("p", "about", laid.about), make("p", "", laid.pace));
  if (!kind) return card;
  card.append(make("p", "about", kind.about), make("p", "", timeFor(kind, ownKinds(known))));
  const use = useOf(at, known);
  if (use) card.append(make("p", "", use));
  const shots = shotsOf(kind, known.weapons);
  if (shots) {
    card.append(make("p", "", shots), make("dl", "standings", ...gunRows(at, known).map(rowOf)));
  }
  return card;
}
