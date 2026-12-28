/** How the brood carrier walks: heavy, one leg after the other. */

import { type Build, Gait } from "../gait.ts";
import { HOMES } from "./rig.ts";

const BUILD: Build = {
  homes: HOMES,
  // Hind left, front left, hind right, front right.
  turns: [
    [0.25, 0.25],
    [0.75, 0.75],
    [0, 0],
    [0.5, 0.5],
  ],
  tread: [0.8, 1.35],
  furthest: 0.8,
  mostUp: 2,
  down: [0.76, 0.6],
  high: [0.22, 0.34],
  // They come down fast.
  stamps: 1.25,
  paces: [0.8, 3.2],
  sets: [0.3, 0.12],
  round: 1.95,
  step: { seconds: 0.45, off: 0.14, turn: 0.35 },
  quickest: 0.22,
};

export const gaitOf = (id: number): Gait => new Gait(id, BUILD);
