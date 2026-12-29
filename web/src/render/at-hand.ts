/** What is close to somebody who strikes with something heavy: enemies, and walls. */

import type { Frame } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import { ownerIn, ownKindIn } from "../sim/snapshot.ts";
import type { Struck } from "./figures.ts";

/** Those of a structure: its middle, half of its size and its height, in metres. */
export interface Walls {
  owner: number;
  x: number;
  z: number;
  heading: number;
  wide: number;
  deep: number;
  high: number;
}

type Kinds = () => readonly Pick<UnitKind, "radius_cm" | "steers">[];

/** Whoever strikes has to raise nothing for what is further away than this. */
export const CLOSE_M = 10;
/** No vehicle is as wide as this. */
const WIDE_M = 10;
/** Where a blow lands on a vehicle, on somebody small, and on a wall that is higher than that. */
const [DECK_M, LOW_M, FACE_M] = [1.6, 0.15, 1.7];
/** Higher than this nobody strikes from above. */
const TOP_M = 2.4;
/** So far behind the edge of something, and so far before the face of a wall. */
const [IN_M, BEFORE_M] = [0.7, 0.3];
/** The simulation says where a blow hit, and this close to it is what was hit. */
const HITS_M = 1.3;

export class AtHand {
  readonly #kinds: Kinds;
  readonly #walls: () => readonly Walls[];

  constructor(kinds: Kinds, walls: () => readonly Walls[]) {
    this.#kinds = kinds;
    this.#walls = walls;
  }

  /** Metres from someone in the frame to the edge of the nearest enemy, if one is closer than `far`. */
  nearest(frame: Frame, who: number, far = CLOSE_M): number | undefined {
    const kinds = this.#kinds();
    const owner = ownerIn(frame.packed[who] ?? 0);
    const [x, z] = [frame.x[who] ?? 0, frame.z[who] ?? 0];
    let least = far;
    for (let i = 0; i < frame.count; i++) {
      const [dx, dz] = [(frame.x[i] ?? 0) - x, (frame.z[i] ?? 0) - z];
      if (Math.abs(dx) > far + WIDE_M || Math.abs(dz) > far + WIDE_M) continue;
      const packed = frame.packed[i] ?? 0;
      if (ownerIn(packed) === owner) continue;
      const radius = (kinds[ownKindIn(packed)]?.radius_cm ?? 0) / 100;
      least = Math.min(least, Math.hypot(dx, dz) - radius);
    }
    for (const walls of this.#walls()) {
      if (walls.owner !== owner) least = Math.min(least, distance(walls, x, z));
    }
    return least < far ? least : undefined;
  }

  /** What somebody at x and z hits with a blow that lands at the other place. */
  struck(frame: Frame, x: number, z: number, toX: number, toZ: number): Struck {
    const away = Math.hypot(toX - x, toZ - z);
    const kinds = this.#kinds();
    for (let i = 0; i < frame.count; i++) {
      const [dx, dz] = [(frame.x[i] ?? 0) - toX, (frame.z[i] ?? 0) - toZ];
      if (Math.abs(dx) > HITS_M || Math.abs(dz) > HITS_M) continue;
      const kind = kinds[ownKindIn(frame.packed[i] ?? 0)];
      if (kind?.steers) return { away: away - kind.radius_cm / 100 + IN_M, high: DECK_M };
    }
    const hit = this.#walls().find((walls) => distance(walls, toX, toZ) < HITS_M);
    if (!hit) return { away, high: LOW_M };
    const far = distance(hit, x, z);
    if (hit.high > TOP_M) return { away: far - BEFORE_M, high: FACE_M };
    return { away: far + IN_M, high: hit.high };
  }
}

/** Metres from a place to the nearest wall, or 0 inside. */
function distance({ x, z, heading, wide, deep }: Walls, toX: number, toZ: number): number {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  const [dx, dz] = [toX - x, toZ - z];
  const [right, front] = [dx * cos + dz * sin, dx * sin - dz * cos];
  return Math.hypot(Math.max(0, Math.abs(right) - wide), Math.max(0, Math.abs(front) - deep));
}
