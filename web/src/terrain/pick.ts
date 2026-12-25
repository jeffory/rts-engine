import type { TerrainField } from "./field.ts";

type Vector = readonly [x: number, y: number, z: number];

const STEP_M = 0.4;

/** Where a ray first meets the ground, if it does. `direction` has length 1. */
export function pickGround(
  field: TerrainField,
  [x, y, z]: Vector,
  [dx, dy, dz]: Vector,
): { x: number; z: number } | undefined {
  const { size } = field;
  const inside = (t: number) => {
    const [px, pz] = [x + dx * t, z + dz * t];
    return px >= 0 && pz >= 0 && px <= size && pz <= size;
  };
  const isBelow = (t: number) => y + dy * t <= field.heightAt(x + dx * t, z + dz * t);
  const reach = 2 * size + y;
  for (let t = 0; t < reach; t += STEP_M) {
    if (!inside(t) || !isBelow(t)) continue;
    let [above, below] = [Math.max(0, t - STEP_M), t];
    for (let i = 0; i < 8; i++) {
      const middle = (above + below) / 2;
      if (isBelow(middle)) below = middle;
      else above = middle;
    }
    return { x: x + dx * below, z: z + dz * below };
  }
  return undefined;
}
