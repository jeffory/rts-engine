/** How the breaker walks: on its hammers with long steps, and on four quick feet below. */

import { type Build, Gait } from "../gait.ts";
import { HAMMERS, HOMES } from "./rig.ts";

const FEET: Build = {
  homes: HOMES,
  // Its trot is its walk with the front legs swapped.
  turns: [
    [0.25, 0.5],
    [0.75, 1],
    [0, 0],
    [0.5, 0.5],
  ],
  tread: [0.55, 0.7],
  furthest: 0.44,
  mostUp: 2,
  down: [0.72, 0.36],
  high: [0.12, 0.2],
  stamps: 1,
  paces: [0.8, 4],
  sets: [0.3, 0.12],
  round: 0.85,
  step: { seconds: 0.3, off: 0.08, turn: 0.25 },
  quickest: 0.15,
};

const ARMS: Build = {
  homes: HAMMERS,
  turns: [
    [0, 0],
    [0.5, 0.5],
  ],
  tread: [1, 1.6],
  furthest: 0.95,
  mostUp: 1,
  down: [0.62, 0.42],
  high: [0.35, 0.62],
  // They come down fast.
  stamps: 1.4,
  paces: [1, 5],
  sets: [0.3, 0.12],
  round: 1.75,
  step: { seconds: 0.5, off: 0.15, turn: 9 },
  quickest: 0.18,
};

export const feetOf = (id: number): Gait => new Gait(id, FEET);
export const hammersOf = (id: number): Gait => new Gait(id * 1.7, ARMS);
