/** How things are called on the page. */

import type { Firing } from "./sim/firing.ts";
import type { UnitKind } from "./sim/module.ts";
import type { Obstacle } from "./sim/obstacle.ts";
import type { Load, ThrowPlan } from "./sim/throws.ts";

/** Kinds whose name in the data is not what a player would call them. */
const NAMES: Readonly<Record<string, string>> = {
  machine_gun_squad: "Machine gun team",
  light_vehicle: "Scout car",
  heavy_vehicle: "Tank",
  low_wall: "Sandbags",
  wire: "Wire",
  mines: "Minefield",
};
/** Those of which there are always several, or whose name sounds like it. */
const SEVERAL: ReadonlySet<string> = new Set(["tank_traps", "low_wall", "headquarters"]);

/** "rifle_squad" reads as "Rifle squad", or "Rifle squads" if there are more. */
export function label(name: string, count: number): string {
  const words = NAMES[name] ?? name.replaceAll("_", " ");
  // "Barracks" sounds like several already.
  const same = count === 1 || SEVERAL.has(name) || words.endsWith("s");
  return words.charAt(0).toUpperCase() + words.slice(1) + (same ? "" : "s");
}

/** For where a picture already says that it is a squad, and where there is little room. */
export const short = (name: string): string =>
  name === "brood_carrier" ? "Carrier" : label(name, 1).replace(/ (squad|team|pack)$/, "");

/** "tanks, moles and trucks" */
export function together(words: readonly string[]): string {
  const last = words.at(-1) ?? "";
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${last}` : last;
}

/** "2 rifle squads" */
export const count = (number: number, name: string): string =>
  `${number} ${label(name, number).toLowerCase()}`;

/** "2 rifle squads, 1 tank" */
export function listed(
  units: readonly { kind: number; count: number }[],
  kinds: readonly Named[],
): string {
  return units.map((some) => count(some.count, kinds[some.kind]?.name ?? "?")).join(", ");
}

type Named = Pick<UnitKind, "name">;

/** "a tank" */
export function one(kind: Named | undefined): string {
  const name = label(kind?.name ?? "?", 1).toLowerCase();
  if (SEVERAL.has(kind?.name ?? "")) return name;
  return `${/^[aeiou]/.test(name) ? "an" : "a"} ${name}`;
}

/** "barracks", "a motor pool" or "2 nests", for what has to stand before something else. */
export function needed(number: number, name: string): string {
  if (number > 1) return count(number, name);
  return label(name, 1).endsWith("s") ? label(name, 1).toLowerCase() : one({ name });
}

/** How the name of a place reads in the middle of a sentence. */
export const within = (place: string): string =>
  place.startsWith("The ") ? `the ${place.slice(4)}` : `the ${place}`;

/** "Old pumps are", but "The crossing is" and "Mountain pass is" */
export const areOrIs = (place: string): string => (/[^su]s$/.test(place) ? "are" : "is");

/** "another tank" */
export function another(kind: Named): string {
  return `${SEVERAL.has(kind.name) ? "more" : "another"} ${label(kind.name, 1).toLowerCase()}`;
}

/** Why nobody can work somewhere yet, for someone who plans it. */
export function inTheWay({ why, kind }: Obstacle, kinds: readonly Named[]): string {
  const who = one(kinds[kind]);
  switch (why) {
    case "leaves":
      return `${who.charAt(0).toUpperCase()}${who.slice(1)} is in the way and will move`;
    case "stuck":
      return `${who.charAt(0).toUpperCase()}${who.slice(1)} in the way cannot get out`;
    case "enemy":
      return `An enemy ${who.replace(/^an? /, "")} is in the way`;
    case "wreck":
      return "A wreck is in the way";
  }
}

/** The same for those who are there and wait. */
export function waitsFor(obstacle: Obstacle, kinds: readonly Named[]): string {
  if (obstacle.why !== "leaves") return inTheWay(obstacle, kinds);
  return `Waiting for ${one(kinds[obstacle.kind])} to move`;
}

/** Why shells do not land at a place, or not those of everybody. Empty if they do. */
export function whyNot({ verdict, whom }: Firing, kinds: readonly Named[]): string {
  switch (verdict) {
    case "fires":
      return "";
    case "short":
      return "Something in the way";
    case "own-side":
      return `${label(kinds[whom ?? -1]?.name ?? "?", 1)} in danger`;
    case "too-close":
      return "Too close";
    case "too-far":
      return "Too far";
    case "blocked":
      return "No clear shot";
  }
}

/** Why nobody throws anything at a place, or not yet. Empty if somebody does. */
export function whyNoThrow(
  what: Load,
  { ready, waits }: Pick<ThrowPlan, "ready" | "waits">,
): string {
  switch (ready) {
    case "ready":
      return "";
    case "waits":
      return waits > 0
        ? `Ready in ${Math.ceil(waits)} s`
        : `Has ${what === "smoke" ? "other smoke to lay" : "one to throw"} first`;
    case "moves":
      return "Has to stand still first";
    case "too-far":
      return "Too far away";
    case "busy":
      return "Nobody can throw now";
    case "own-side":
      return "Our own people are too close";
    case "walls":
      return "Only through a slit, from close by";
  }
}

/** How many there are of each kind. */
export function counted(units: readonly { kind: number }[]): { kind: number; count: number }[] {
  const counts = new Map<number, number>();
  for (const { kind } of units) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return [...counts].map(([kind, count]) => ({ kind, count }));
}

/** "1,240" */
export const amount = (sum: number): string => sum.toLocaleString("en");

/** "1:05" */
export const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
