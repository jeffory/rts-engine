/** Shows whom units guard: four arcs on the ground round that one, like arms. */

import type { TerrainField } from "../terrain/field.ts";
import { type Figure, Rounds } from "./rounds.ts";

/** How much of the ring each of the four covers, in radians. */
const ARC = 1;
const DASHES = 6;
const QUARTER = Math.PI / 2;

const ARMS: Figure = {
  width: 0.24,
  inside: true,
  draw(put, radius) {
    const dash = ARC / DASHES;
    for (let side = 0; side < 4; side++) {
      const from = (side + 0.5) * QUARTER - ARC / 2;
      for (let i = 0; i < DASHES; i++) {
        // A little longer than their share, so that the arcs have no cracks.
        put(from + (i + 0.5) * dash, QUARTER, dash * radius * 1.04);
      }
    }
  },
};

export const guardMarks = (ground: TerrainField): Rounds => new Rounds(ground, ARMS);
