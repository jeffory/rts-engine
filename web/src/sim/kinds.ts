import type { BattleInfo, MatchSide, UnitKind } from "./module.ts";

/** Those that a player can select, and nothing that only goes along with them. */
export function selectable<Kind extends Pick<UnitKind, "companion">>(kinds: readonly Kind[]) {
  const along = new Set(kinds.map(({ companion }) => companion));
  return kinds.filter((_, kind) => !along.has(kind));
}

/** All that the player can have in this battle. */
export function ownKinds({
  unit_kinds,
  skirmish,
}: Pick<BattleInfo, "unit_kinds"> & { skirmish: { sides: MatchSide[] } | null }): UnitKind[] {
  const ours = skirmish?.sides.find(({ computer }) => !computer);
  if (!ours) return unit_kinds.filter(({ used_up }) => !used_up);
  const trained = new Set(ours.trains.flatMap(({ units }) => units.map(({ unit }) => unit)));
  return unit_kinds.filter((_, kind) => trained.has(kind));
}

/** The numbers of all kinds of which something is true. */
export const which = <K>(kinds: readonly K[], is: (kind: K) => boolean | undefined): Set<number> =>
  new Set(kinds.flatMap((kind, i) => (is(kind) ? [i] : [])));
