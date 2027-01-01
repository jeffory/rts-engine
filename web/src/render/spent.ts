/** Those who blow themselves up leave nobody behind to fall down. */

import type { WeaponKind } from "../sim/module.ts";
import type { BattleEvent } from "../sim/snapshot.ts";

type Weapons = readonly Pick<WeaponKind, "spends_itself">[];

/** Whoever of these died by going off where they stood, and was not shot before that. */
export function spentIn(events: readonly BattleEvent[], weapons: Weapons): ReadonlySet<number> {
  const went = events.filter(
    ({ type, weapon }) => type === "blast" && weapons[weapon]?.spends_itself,
  );
  const spent = new Set<number>();
  if (went.length === 0) return spent;
  for (const { type, entity, weapon, x, z } of events) {
    if (type !== "death") continue;
    // It takes one to go off, even if two stood in the same place.
    const at = went.findIndex((one) => one.weapon === weapon && one.x === x && one.z === z);
    if (at < 0) continue;
    went.splice(at, 1);
    spent.add(entity);
  }
  return spent;
}
