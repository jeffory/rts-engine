import type { UnitKind } from "./module.ts";

/** Those that a player can select, and nothing that only goes along with them. */
export function selectable<Kind extends Pick<UnitKind, "companion">>(kinds: readonly Kind[]) {
  const along = new Set(kinds.map(({ companion }) => companion));
  return kinds.filter((_, kind) => !along.has(kind));
}
