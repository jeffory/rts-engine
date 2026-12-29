/** What the buildings of the player train, one by one and by their kind. */

import { placeInRow } from "../buildings.ts";
import type { StructureKind } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import { coursesOf, type Stand, schoolOf } from "./stand.ts";

/** How it stands with the queue of one building. Times are in seconds. */
export interface Yard {
  queue: readonly number[];
  rally: { x: number; z: number } | undefined;
  /** How much of the first course is over, from 0 to 1, and how long it goes on. */
  share: number;
  left: number;
  /** How long it takes until all of them are ready. */
  busy: number;
}

type Building = Pick<Structure, "id" | "kind" | "owner">;

export function yardOf(stand: Stand, { id, kind }: Pick<Structure, "id" | "kind">): Yard {
  const { queue = [], done = 0, rally } = schoolOf(stand, id) ?? {};
  const courses = coursesOf(stand, kind);
  const times = queue.map((unit) => courses.find((c) => c.unit === unit)?.seconds ?? 0);
  const [first = 0] = times;
  return {
    queue,
    rally,
    share: first > 0 ? Math.min(1, done / first) : 0,
    left: Math.max(0, Math.ceil(first - done)),
    busy: Math.max(0, times.reduce((sum, seconds) => sum + seconds, 0) - done),
  };
}

/** All buildings of one kind. */
export interface School {
  kind: number;
  ids: readonly number[];
  /** How many wait in all of them together. */
  waiting: number;
  /** How far whoever is ready first has got, from 0 to 1. */
  share: number;
}

/**
 * Of the kinds that train somebody, as far as the player has any. The main one is first,
 * and the others come as in the row of buildings to put up.
 */
export function schoolsOf(
  stand: Stand,
  all: readonly Building[],
  player: number,
  { structures }: { structures: readonly Pick<StructureKind, "name">[] },
): readonly School[] {
  const { trains, main } = stand.ours;
  const kinds = trains.map(({ structure }) => structure);
  // Nobody puts up the main one.
  const place = (kind: number) => (kind === main ? -1 : placeInRow(structures[kind]?.name));
  return kinds
    .toSorted((a, b) => place(a) - place(b))
    .flatMap((kind) => {
      const ours = all.filter((one) => one.owner === player && one.kind === kind);
      if (ours.length === 0) return [];
      const yards = ours.map((one) => yardOf(stand, one));
      const busy = yards.filter(({ queue }) => queue.length > 0);
      const [next] = busy.toSorted((a, b) => a.left - b.left);
      const waiting = busy.reduce((sum, { queue }) => sum + queue.length, 0);
      return [{ kind, ids: ours.map(({ id }) => id), waiting, share: next?.share ?? 0 }];
    });
}
