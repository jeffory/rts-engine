/** How things are called on the page. */

import type { UnitKind } from "./sim/module.ts";

/** Kinds whose name in the data is not what a player would call them. */
const NAMES: Readonly<Record<string, string>> = {
  light_vehicle: "Scout car",
  heavy_vehicle: "Tank",
};

/** "rifle_squad" reads as "Rifle squad", or "Rifle squads" if there are more. */
export function label(name: string, count: number): string {
  const words = NAMES[name] ?? name.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1) + (count === 1 ? "" : "s");
}

/** For where a picture already says that it is a squad. */
export const short = (name: string): string => label(name, 1).replace(/ (squad|pack)$/, "");

/** "2 rifle squads" */
export const count = (number: number, name: string): string =>
  `${number} ${label(name, number).toLowerCase()}`;

/** "2 rifle squads, 1 tank" */
export function listed(
  units: readonly { kind: number; count: number }[],
  kinds: readonly Pick<UnitKind, "name">[],
): string {
  return units.map((some) => count(some.count, kinds[some.kind]?.name ?? "?")).join(", ");
}

export const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
