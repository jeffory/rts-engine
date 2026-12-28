/** Whoever is new and comes up out of the ground beside their building. */

import type * as THREE from "three";

/** How fast somebody of one metre comes up. Large ones are faster, but take longer. */
const RATE = 1.25;

/** How high something is that stands on the ground, in metres. */
export function tallness(geometry: THREE.BufferGeometry): number {
  geometry.computeBoundingBox();
  return geometry.boundingBox?.max.y ?? 0;
}

/** How deep somebody so high begins, so that nothing of them is seen, and their metres per second. */
export const emerging = (tall: number): { deep: number; rate: number } => ({
  deep: tall + 0.1,
  rate: RATE * Math.sqrt(tall),
});
