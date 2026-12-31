/**
 * Creatures that climb on machines. The simulation has them at a place over the
 * machine, where nobody else can be, and that is how they are known here.
 */

import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import { ownerIn, ownKindIn } from "../sim/snapshot.ts";

/** The places in `world::clinging` are this close to its middle at most, in parts of its radius. */
const WITHIN = 0.75;
/** They stand this high on it, in parts of its height. The rest is its turret. */
export const DECK = 0.62;

/** Whoever is at least this large can be climbed on, unless it is in the air. */
const LARGE_CM = 130;

type Kind = Partial<Pick<UnitKind, "clings" | "movement" | "radius_cm">>;

/** The one in the frame on whose back somebody is. */
export function mountOf(frame: Frame, kinds: readonly Kind[], who: number): number | undefined {
  const mine = frame.packed[who] ?? 0;
  if (!kinds[ownKindIn(mine)]?.clings) return undefined;
  const [x, z] = [frame.x[who] ?? 0, frame.z[who] ?? 0];
  for (let i = 0; i < frame.count; i++) {
    const packed = frame.packed[i] ?? 0;
    const kind = kinds[ownKindIn(packed)];
    const { radius_cm = 0, movement } = kind ?? {};
    const large = radius_cm >= LARGE_CM && movement !== "hover";
    if (!large || ownerIn(packed) === ownerIn(mine)) continue;
    const within = (WITHIN * radius_cm) / 100;
    if (Math.hypot((frame.x[i] ?? 0) - x, (frame.z[i] ?? 0) - z) <= within) return i;
  }
  return undefined;
}
