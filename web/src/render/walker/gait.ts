/** How the walker goes: with long steps, and feet that are lifted over whatever is there. */

import { type Build, Gait } from "../gait.ts";
import { HOMES } from "./rig.ts";

const BUILD: Build = {
  homes: HOMES,
  // At a walk one foot after the other, and two across from each other when it is in a hurry.
  turns: [
    [0.25, 0.5],
    [0.75, 1],
    [0, 0],
    [0.5, 0.5],
  ],
  tread: [1.3, 2.3],
  furthest: 1.45,
  mostUp: 1,
  down: [0.78, 0.6],
  high: [0.75, 1],
  // Up at once, and down with all their weight.
  stamps: 1.25,
  paces: [1, 4],
  sets: [0.3, 0.12],
  round: 3.1,
  step: { seconds: 0.8, off: 0.35, turn: 9 },
  quickest: 0.3,
};

export const gaitOf = (id: number): Gait => new Gait(id, BUILD);
