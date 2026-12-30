/** How the delver walks: low and heavy, with short legs that have to be quick. */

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
  tread: [0.5, 0.66],
  furthest: 0.44,
  mostUp: 2,
  down: [0.72, 0.5],
  high: [0.13, 0.24],
  // They come down fast.
  stamps: 1.2,
  paces: [0.8, 4],
  sets: [0.3, 0.12],
  round: 1.4,
  step: { seconds: 0.3, off: 0.1, turn: 0.35 },
  quickest: 0.12,
};

export const gaitOf = (id: number): Gait => new Gait(id, BUILD);
