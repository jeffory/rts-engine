/**
 * Grass and stones make way for a hole while it is dug. The simulation only says
 * that something stands on that ground once it is finished.
 */

export interface Clearing {
  x: number;
  z: number;
  radius: number;
}

/** Metres that a hole grows before anybody looks at the grass again. */
const STEP_M = 0.2;

export function sameClearings(before: readonly Clearing[], now: readonly Clearing[]): boolean {
  if (before.length !== now.length) return false;
  return before.every(({ x, z, radius }, i) => {
    const other = now[i];
    return other?.x === x && other.z === z && Math.abs(other.radius - radius) < STEP_M;
  });
}

/** `places` has a matrix for each tuft or stone. Says whether that has changed any. */
export function clearAway(places: Float32Array, clearings: readonly Clearing[]): boolean {
  let changed = false;
  for (let at = 0; at < places.length; at += 16) {
    const [x, z] = [places[at + 12] ?? 0, places[at + 14] ?? 0];
    if (places[at + 5] === 0) continue;
    if (!clearings.some((one) => Math.hypot(one.x - x, one.z - z) < one.radius)) continue;
    places.fill(0, at, at + 12);
    changed = true;
  }
  return changed;
}
