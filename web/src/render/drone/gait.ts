/** How the drone walks. */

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
  // More, and the legs do not reach.
  tread: [0.42, 0.42],
  furthest: 0.29,
  mostUp: 2,
  down: [0.8, 0.52],
  high: [0.075, 0.115],
  stamps: 1,
  paces: [0.7, 2.2],
  sets: [0.3, 0.12],
  round: 0.57,
  step: { seconds: 0.3, off: 0.05, turn: 0.18 },
  quickest: 0.085,
};

export const droneGait = (id: number): Gait => new Gait(id, BUILD);
