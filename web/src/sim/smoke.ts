/** Reads the answers about smoke from `crates/sim/src/query.rs`. */

const WORDS = 8;

/** Smoke that the player knows of. It does not move, so its place tells it from others. */
export interface Cloud {
  /** Its middle, in metres. */
  x: number;
  z: number;
  /** The radius that it spreads to, and the one it has now. */
  wide: number;
  radius: number;
  /** Whether the player's own side laid it. */
  own: boolean;
  /** Ticks until it lands, or 0. Nobody hears of smoke of others that is still in the air. */
  lands: number;
  /** Ticks until nothing is left of it. Of the smoke of others nobody knows that. */
  left: number | undefined;
  /** The unit that lays it. Of the smoke of others nobody knows that either. */
  by: number | undefined;
}

export function decodeSmoke(buffer: ArrayBuffer): Cloud[] {
  const words = new Int32Array(buffer);
  return Array.from({ length: words.length / WORDS }, (_, i) => {
    const row = words.subarray(i * WORDS, (i + 1) * WORDS);
    const [x = 0, z = 0, wide = 0, radius = 0, own = 0, lands = 0, left = -1, by = -1] = row;
    return {
      x: x / 100,
      z: z / 100,
      wide: wide / 100,
      radius: radius / 100,
      own: own === 1,
      lands,
      left: left < 0 ? undefined : left,
      by: by < 0 ? undefined : by,
    };
  });
}
