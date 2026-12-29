/**
 * What engineers can put up, in the order in which the player chooses from it.
 * What each is like is in `data/structures.json`, or in `line-works.ts` for what
 * is laid along a line. All have a sign in `sight/marks` and a picture in
 * `sight/buildings`, both named like the kind.
 */

import type { Key } from "./keys/key.ts";
import type { BattleInfo, Need, StructureKind } from "./sim/module.ts";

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
  // For a side that has nothing of the next two.
  group("Mine", ["KeyT", "KeyY", "KeyU"], ["shift_house", "conversion_yard", "headquarters"]),
  group(
    "Base",
    ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6"],
    ["command_post", "supply_depot", "landing_pad", "signal_mast", "aid_station", "repair_yard"],
  ),
  group(
    "Army",
    ["KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP"],
    ["barracks", "armoury", "motor_pool", "tank_works", "drone_hangar", "laboratory"],
  ),
  group(
    "Defence",
    ["KeyZ", "KeyX", "KeyC", "KeyV", "KeyN", "KeyM", "Comma", "Period"],
    ["bunker", "sentry_gun", "gun_pit", "watchtower", "tank_traps", "low_wall", "wire", "mines"],
  ),
];

type Offer = Pick<BattleInfo, "may_lay"> & {
  structures: readonly Pick<StructureKind, "name" | "may_build" | "only_in_matches">[];
};
type Side = { builds: readonly { structure: number }[] };

/** The groups with what can be built in this battle, without those that have nothing. */
export function offered({ structures, may_lay }: Offer, side?: Side): Group[] {
  // In a match it is the side that says what it can build.
  const built = structures
    .filter(({ may_build, only_in_matches }, at) => {
      const allows = side?.builds.some(({ structure }) => structure === at) ?? !only_in_matches;
      return may_build && allows;
    })
    .map(({ name }) => name);
  const allowed = new Set([...built, ...may_lay]);
  return GROUPS.map(({ name, choices }) => ({
    name,
    choices: choices.filter(({ kind }) => allowed.has(kind)),
  })).filter(({ choices }) => choices.length > 0);
}

/**
 * The kinds that need the one right before them in the row of their group, which
 * is where the row can show it. What needs something else than that has to be
 * moved there in `GROUPS`.
 */
export function followers(
  groups: readonly Group[],
  structures: readonly Pick<StructureKind, "name">[],
  side: { builds: readonly { structure: number; needs: readonly Need[] }[] } | undefined,
): ReadonlySet<string> {
  const needs = (kind: string, other: string | undefined) =>
    side?.builds
      .find(({ structure }) => structures[structure]?.name === kind)
      ?.needs.some(({ structure }) => structures[structure]?.name === other);
  const pairs = groups.flatMap(({ choices }) =>
    choices.map(({ kind }, i) => [kind, choices[i - 1]?.kind] as const),
  );
  return new Set(
    pairs.filter(([kind, before]) => before && needs(kind, before)).map(([kind]) => kind),
  );
}

/**
 * The only building that a side puts up, with its place in `structures`. There
 * is nothing to choose from then. `digs` is whether the builders can lay lines.
 */
export function onlyOne(
  { structures, may_lay }: Offer,
  side: Side | undefined,
  digs: boolean,
): number | undefined {
  if (!side || (digs && may_lay.length > 0)) return undefined;
  const built = side.builds.filter(({ structure }) => structures[structure]?.may_build);
  return built.length === 1 ? built[0]?.structure : undefined;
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
