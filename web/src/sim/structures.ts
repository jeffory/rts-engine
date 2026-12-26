/** Reads what `write_structure` in `crates/sim/src/query.rs` writes. */

import { type Obstacle, obstacleIn } from "./obstacle.ts";

export interface Structure {
  id: number;
  /** Who planned it. Whoever is inside uses it, whatever this says. */
  owner: number;
  /** Index into `BattleInfo.structures`. */
  kind: number;
  /** Its middle, in metres. */
  x: number;
  z: number;
  /** Which way its front faces, in radians clockwise from north. */
  heading: number;
  /** Height of its floor in metres. */
  floor: number;
  /** In percent. Until it is finished this is how far the work has come. */
  health: number;
  finished: boolean;
  /** The unit that holds it, and how many of that are inside by now. */
  garrison: number | undefined;
  inside: number;
  /** The player whose unit is inside. */
  holder: number | undefined;
  /** Who keeps those who are there from building it. */
  obstacle: Obstacle | undefined;
}

const WORDS = 13;

export function decodeStructures(buffer: ArrayBuffer): Structure[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / WORDS }, (_, i) => {
    const row = words.subarray(i * WORDS, (i + 1) * WORDS);
    const [id = 0, owner = 0, kind = 0, x = 0, z = 0, facing = 0, floor = 0] = row;
    const [health = 0, finished = 0, garrison = -1, inside = 0] = row.subarray(7);
    const [inTheWay = 0, holder = -1] = row.subarray(11);
    return {
      id,
      owner,
      kind,
      x: x / 100,
      z: z / 100,
      heading: Math.atan2((facing << 16) >> 16, -(facing >> 16)),
      floor: floor / 100,
      health,
      finished: finished === 1,
      garrison: garrison < 0 ? undefined : garrison,
      inside,
      holder: holder < 0 ? undefined : holder,
      obstacle: obstacleIn(inTheWay),
    };
  });
}

export function decodeSite(buffer: ArrayBuffer): {
  fits: boolean;
  floor: number;
  obstacle: Obstacle | undefined;
} {
  const [fits = 0, floor = 0, inTheWay = 0] = new Int32Array(buffer);
  return { fits: fits === 1, floor: floor / 100, obstacle: obstacleIn(inTheWay) };
}
