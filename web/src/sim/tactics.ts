/** Reads the answers about places, cover and targets from `crates/sim/src/query.rs`. */

export interface Worth {
  /** In metres. */
  x: number;
  z: number;
  /** Protection in percent, or the owner for `claims`. See the query. */
  value: number;
}

export function decodeWorth(buffer: ArrayBuffer): Worth[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / 3 }, (_, i) => ({
    x: (words[3 * i] ?? 0) / 100,
    z: (words[3 * i + 1] ?? 0) / 100,
    value: words[3 * i + 2] ?? 0,
  }));
}

/** Where someone would take up position. The value is the protection there. */
export interface Place extends Worth {
  /** The id of the entity. */
  who: number;
  /** Which way their gun would be set up, in radians, if it has an arc. */
  gun?: number | undefined;
  /** Whether it would rest on an edge. */
  rests: boolean;
}

export function decodePlaces(buffer: ArrayBuffer): Place[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / 7 }, (_, i) => {
    const [x = 0, z = 0, value = 0, who = 0, east = 0, south = 0, rests = 0] = words.subarray(
      7 * i,
      7 * i + 7,
    );
    const gun = east === 0 && south === 0 ? undefined : Math.atan2(east, -south);
    return { x: x / 100, z: z / 100, value, who, gun, rests: rests === 1 };
  });
}

export interface LineOfFire {
  from: [number, number];
  to: [number, number];
  owner: number;
  /** How much of the fire the ground keeps off the target, in percent. */
  protection: number;
}

export function decodeLinesOfFire(buffer: ArrayBuffer): LineOfFire[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / 6 }, (_, i) => {
    const [a = 0, b = 0, c = 0, d = 0, owner = 0, protection = 0] = words.subarray(
      6 * i,
      6 * i + 6,
    );
    return { from: [a / 100, b / 100], to: [c / 100, d / 100], owner, protection };
  });
}
