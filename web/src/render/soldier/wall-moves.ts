/**
 * What soldiers do behind a low wall. It is as high as somebody on their knees
 * can shoot over, and too low to stand behind.
 */

import type { Cover } from "../figures.ts";
import * as ledgeMoves from "./ledge-moves.ts";
import { aim, kneel, type Manner, type Moment } from "./moves.ts";
import type { Pose } from "./pose.ts";
import type { Rig } from "./rig.ts";

/** What hangs lowest from a weapon is this high for someone on their knees, in metres. */
const KNEELING_M = 0.8;
/** So much room is left between that and the wall. */
const CLEAR_M = 0.04;
/** Nobody can straighten up further than this without getting to their feet. */
const MOST_LIFT_M = 0.24;
/** From the middle of a wall to its foot, and from someone's hips to their knee. */
const [THICK_M, KNEE_M] = [0.46, 0.62];

/** On their knees, or as far up as it takes to have the weapon over the wall. */
export function over(rig: Rig, manner: Manner, { away, high }: Cover, moment: Moment): Pose {
  const lift = Math.max(0, high + CLEAR_M - KNEELING_M);
  if (lift > MOST_LIFT_M) return aim(rig, manner, moment);
  const p = kneel(rig, manner, moment);
  // Half of it comes from the hips, and the rest from the arms.
  p.up += lift / 2;
  p.heave += lift / 2;
  const back = Math.min(0, away - THICK_M - KNEE_M);
  p.ahead += back;
  p.left.ahead += back;
  p.right.ahead += back;
  return p;
}

/** Down behind it and along it: on the ground, or on the toes and bent double. */
export function hide(rig: Rig, manner: Manner, seconds: number, sits: boolean): Pose {
  if (!sits) {
    const p = ledgeMoves.crouch(rig, manner, seconds);
    p.up -= 0.06;
    p.bend += 0.32;
    p.nod += 0.2;
    // Anything as long as a machine gun would point into the ground.
    if (manner.setsUp) p.raise += 0.3;
    return p;
  }
  const p = ledgeMoves.sit(rig, manner, seconds, true);
  p.bend += 0.2;
  p.nod += 0.15;
  return p;
}
