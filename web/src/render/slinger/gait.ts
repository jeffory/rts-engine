/** How the slinger walks: high on four thin legs, with long and quick steps. */

import { type Build, Gait } from "../gait.ts";
import { HOMES } from "./rig.ts";

const BUILD: Build = {
  homes: HOMES,
  // Its trot is its walk with the front legs swapped.
  turns: [
    [0.25, 0.5],
    [0.75, 1],
    [0, 0],
    [0.5, 0.5],
  ],
  tread: [0.8, 1.3],
  furthest: 0.82,
  mostUp: 2,
  down: [0.72, 0.5],
  high: [0.34, 0.56],
  // They are pulled up at once, and stab down.
  stamps: 0.85,
  paces: [0.8, 4.5],
  sets: [0.3, 0.12],
  round: 1.4,
  // The feet are points, so it does not matter how they are turned.
  step: { seconds: 0.34, off: 0.14, turn: 9 },
  quickest: 0.14,
};

export const gaitOf = (id: number): Gait => new Gait(id, BUILD);
