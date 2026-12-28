/** What goes on around someone, as those who play them need it. */

import {
  gunIn,
  gunUpIn,
  isDazed,
  isPinned,
  isResting,
  isSuppressed,
  isWorking,
  Order,
  orderIn,
} from "../sim/snapshot.ts";
import type { TerrainField } from "../terrain/field.ts";
import type { Situation } from "./figures.ts";
import { around } from "./place.ts";
import type { Place } from "./trench-places.ts";

/** Ground this far below its old height leaves no room to lie down. */
const DUG_IN_M = 0.6;

export const level = () => 0;

/** That in some place. `packed` is from the snapshot. */
export function situation(
  field: TerrainField,
  x: number,
  z: number,
  heading: number,
  aim: number,
  packed = 0,
  state = 0,
  stay?: Readonly<Place>,
  y = 0,
): Situation {
  // What someone rests a gun on is measured from where they are seen.
  const higher = stay?.between
    ? around(field, heading, stay.x, stay.z, y)
    : around(field, heading, x, z);
  return {
    heading,
    aim,
    // Whoever falls back runs, however much is shot at them.
    suppressed: isSuppressed(packed) && orderIn(packed) !== Order.FallBack,
    pinned: isPinned(packed),
    working: isWorking(packed),
    dugIn: field.dugAt(x, z) > DUG_IN_M,
    cover: field.wallNear(x, z),
    gun: gunIn(state),
    gunUp: gunUpIn(state),
    rests: isResting(state),
    dazed: isDazed(state),
    ground: higher,
  };
}
