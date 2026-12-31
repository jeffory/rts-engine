/**
 * What engineers can put up, in the order in which the player chooses from it.
 * What each is like is in `data/structures.json`, or in `line-works.ts` for what
 * is laid along a line. All have a sign in `sight/marks` and a picture in
 * `sight/buildings`, both named like the kind.
 */

import type { Key } from "./keys/key.ts";
import type { BattleInfo, Need, StructureKind, UnitKind } from "./sim/module.ts";

export interface Choice {
  kind: string;
  /**
   * Chooses it while the player is choosing, whatever else that key is for. It
   * goes by where the key is, and stays the same if another building is missing.
   */
  key: Key;
}

export interface Group {
  name: string;
  choices: readonly Choice[];
}

/** A row of the keyboard for each group. */
const group = (name: string, keys: readonly Key[], kinds: readonly string[]): Group => ({
  name,
  choices: kinds.map((kind, i) => ({ kind, key: keys[i] ?? "" })),
});

export const GROUPS: readonly Group[] = [
  // These two are for sides that have nothing of the others.
  group("Brood", ["KeyT", "KeyY", "KeyU", "KeyI"], ["nest", "larder", "tunnel_mouth", "roost"]),
  group(
    "Mine",
    ["KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP"],
    ["shift_house", "conversion_yard", "crusher", "headquarters", "rivet_tower", "hoist"],
  ),
  group(
    "Base",
    ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6"],
    ["command_post", "supply_depot", "laboratory", "signal_mast", "aid_station", "repair_yard"],
  ),
  group(
    "Army",
    ["KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP"],
    ["barracks", "armoury", "motor_pool", "tank_works", "drone_hangar", "landing_pad"],
  ),
  group(
    "Defence",
    ["KeyZ", "KeyX", "KeyC", "KeyV", "KeyN", "KeyM", "Comma", "Period"],
    ["bunker", "sentry_gun", "gun_pit", "watchtower", "tank_traps", "low_wall", "wire", "mines"],
  ),
];

/** Where a kind stands among all of them, so that other lists can have the same order. */
export function placeInRow(kind: string | undefined): number {
  const all = GROUPS.flatMap(({ choices }) => choices);
  const at = all.findIndex((choice) => choice.kind === kind);
  return at < 0 ? all.length : at;
}

type Offer = Pick<BattleInfo, "may_lay"> & {
  structures: readonly (Pick<StructureKind, "name" | "may_build" | "only_in_matches" | "grows"> &
    Partial<Pick<StructureKind, "tunnel">>)[];
};
type Side = { builds: readonly { structure: number }[] };

/** Who builds: some who open tunnels and nothing else, and some who build the rest. */
export interface Crew {
  tunnels: boolean;
  others: boolean;
}

const EVERYBODY: Crew = { tunnels: true, others: true };

/** Whether somebody of this kind can put up a structure of that one. */
export const putsUp = (
  unit: Pick<UnitKind, "can_build" | "digs_tunnels">,
  structure: Pick<StructureKind, "tunnel"> | undefined,
): boolean => unit.can_build && (unit.digs_tunnels === true) === (structure?.tunnel === true);

/**
 * The groups with what can be built in this battle, without those that have nothing.
 * `digs` is whether some of the builders do: nobody else lays anything along a line.
 */
export function offered(
  { structures, may_lay }: Offer,
  digs: boolean,
  side?: Side,
  crew = EVERYBODY,
): Group[] {
  // In a match it is the side that says what it can build.
  const built = structures
    .filter(({ may_build, only_in_matches, grows, tunnel }, at) => {
      if (tunnel ? !crew.tunnels : !crew.others) return false;
      // Without sides there is nobody who turns into what grows.
      const usual = !only_in_matches && !grows;
      const allows = side?.builds.some(({ structure }) => structure === at) ?? usual;
      return may_build && allows;
    })
    .map(({ name }) => name);
  const allowed = new Set([...built, ...(digs ? may_lay : [])]);
  return GROUPS.map(({ name, choices }) => ({
    name,
    choices: choices.filter(({ kind }) => allowed.has(kind)),
  })).filter(({ choices }) => choices.length > 0);
}

/**
 * The kinds that need one before them in the row of their group, which is where
 * the row can show it, and by how many places that is further left. What needs
 * something else than that has to be moved there in `GROUPS`.
 */
export function followers(
  groups: readonly Group[],
  structures: readonly Pick<StructureKind, "name">[],
  side: { builds: readonly { structure: number; needs: readonly Need[] }[] } | undefined,
): ReadonlyMap<string, number> {
  const needs = (kind: string, other: string) =>
    side?.builds
      .find(({ structure }) => structures[structure]?.name === kind)
      ?.needs.some(({ structure }) => structures[structure]?.name === other);
  const all = groups.flatMap(({ choices }) =>
    choices.map(({ kind }, i) => {
      const before = choices.slice(0, i).findLastIndex((other) => needs(kind, other.kind));
      return [kind, before < 0 ? 0 : i - before] as const;
    }),
  );
  return new Map(all.filter(([, back]) => back > 0));
}

/** What a place is looked for at once, by its place in `structures`. */
export interface AtOnce {
  structure: number;
  /** There is nothing else, so there is no row to choose from. */
  alone: boolean;
}

/**
 * The only building that a side puts up, or the first in the row if all of them
 * grow: those come out all the time, and one key has to do for the usual one.
 * The others can still be chosen then. `digs` and `crew` are as for `offered`. For
 * those who build nothing it is the usual one, which they are shown and cannot use.
 */
export function atOnce(
  battle: Offer,
  side: Side | undefined,
  digs: boolean,
  { tunnels, others } = EVERYBODY,
): AtOnce | undefined {
  const { structures, may_lay } = battle;
  const crew = { tunnels, others: others || !tunnels };
  if (!side || (digs && may_lay.length > 0)) return undefined;
  const built = side.builds
    .map(({ structure }) => structure)
    .filter((structure) => structures[structure]?.may_build)
    .filter((structure) => (structures[structure]?.tunnel ? crew.tunnels : crew.others));
  const [only] = built;
  if (only !== undefined && built.length === 1) return { structure: only, alone: true };
  if (!built.every((structure) => structures[structure]?.grows)) return undefined;
  const first = offered(battle, false, side, crew)[0]?.choices[0]?.kind;
  const structure = structures.findIndex(({ name }) => name === first);
  return structure < 0 ? undefined : { structure, alone: false };
}

/** The one that a key chooses, whichever group is shown. */
export const choiceAt = (groups: readonly Group[], key: Key): Choice | undefined =>
  groups.flatMap(({ choices }) => choices).find((choice) => choice.key === key);

/** The group that a kind belongs to. */
export const groupOf = (groups: readonly Group[], kind: string): Group | undefined =>
  groups.find(({ choices }) => choices.some((choice) => choice.kind === kind));

/** The group after this one, or before it. After the last one comes the first. */
export function nextGroup(
  groups: readonly Group[],
  shown: Group | undefined,
  by: 1 | -1,
): Group | undefined {
  const at = shown ? groups.indexOf(shown) : -1;
  return groups[(at + by + groups.length) % groups.length];
}
