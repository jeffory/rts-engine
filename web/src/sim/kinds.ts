import type { BattleInfo, Level, MatchSide, UnitKind } from "./module.ts";

/** Those that a player can select, and nothing that only goes along with them. */
export function selectable<Kind extends Pick<UnitKind, "companion">>(kinds: readonly Kind[]) {
  const along = new Set(kinds.map(({ companion }) => companion));
  return kinds.filter((_, kind) => !along.has(kind));
}

type Battle = Pick<BattleInfo, "unit_kinds"> & { skirmish: { sides: MatchSide[] } | null };

const oursIn = (sides: readonly MatchSide[]): MatchSide | undefined =>
  sides.find(({ computer }) => !computer);
const trainedBy = (sides: readonly MatchSide[]): Set<number> =>
  new Set(sides.flatMap(({ trains }) => trains.flatMap(({ units }) => units.map((u) => u.unit))));

/** Whether the computer plays all sides of a match, so that the player only watches it. */
export function isWatched(
  info: { skirmish: { sides: readonly Pick<MatchSide, "computer">[] } | null } | undefined,
): boolean {
  const sides = info?.skirmish?.sides ?? [];
  return sides.length > 0 && sides.every(({ computer }) => computer);
}

/** All that the player can have in this battle. */
export function ownKinds({ unit_kinds, skirmish }: Battle): UnitKind[] {
  const ours = oursIn(skirmish?.sides ?? []);
  if (!ours) return unit_kinds.filter(({ only_in_matches }) => !only_in_matches);
  const trained = trainedBy([ours]);
  return unit_kinds.filter((_, kind) => trained.has(kind));
}

/** The player's side, if all of it learns from what each unit lives through. */
export function learnsTogether(info: Pick<Battle, "skirmish"> | undefined): MatchSide | undefined {
  const ours = oursIn(info?.skirmish?.sides ?? []);
  return ours?.learns ? ours : undefined;
}

/** What the units of the player can reach. */
export const levelsFor = (
  info: (Pick<Battle, "skirmish"> & Pick<BattleInfo, "levels">) | undefined,
): readonly Level[] => learnsTogether(info)?.learns ?? info?.levels ?? [];

/** Says of a kind of unit or structure whether an enemy can have it in this battle. */
export function metIn({
  unit_kinds,
  structures,
  skirmish,
}: Battle & Pick<BattleInfo, "structures">) {
  if (!skirmish) {
    return {
      unit: (kind: number) => !unit_kinds[kind]?.only_in_matches,
      // Buildings are only torn down in a match. Here it is about those inside.
      structure: (kind: number) => (structures[kind]?.ports.length ?? 0) > 0,
    };
  }
  const ours = oursIn(skirmish.sides);
  const others = skirmish.sides.filter((side) => side !== ours);
  const trained = trainedBy(others);
  const built = new Set(
    others.flatMap(({ main, builds }) => [main, ...builds.map((b) => b.structure)]),
  );
  return {
    unit: (kind: number) => trained.has(kind),
    structure: (kind: number) => built.has(kind),
  };
}

/** The numbers of all kinds of which something is true. */
export const which = <K>(kinds: readonly K[], is: (kind: K) => boolean | undefined): Set<number> =>
  new Set(kinds.flatMap((kind, i) => (is(kind) ? [i] : [])));
