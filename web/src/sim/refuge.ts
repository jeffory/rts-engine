/** Reads the answer to `refuge` in `crates/sim/src/query.rs`. */

/** Where units fall back to. In metres. */
export interface Refuge {
  x: number;
  z: number;
  radius: number;
  /** At their own edge of the map, which is the same place unless the player chose another. */
  edge: { x: number; z: number };
  chosen: boolean;
}

const HEAD = 6;

/** Undefined in a battle without such a place. */
export function decodeRefuge(buffer: ArrayBuffer): Refuge | undefined {
  const words = new Int32Array(buffer);
  if (words.length < HEAD) return undefined;
  const [x = 0, z = 0, edgeX = 0, edgeZ = 0, radius = 0, chosen = 0] = words;
  return {
    x: x / 100,
    z: z / 100,
    radius: radius / 100,
    edge: { x: edgeX / 100, z: edgeZ / 100 },
    chosen: chosen > 0,
  };
}
