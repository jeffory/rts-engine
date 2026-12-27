/** Rings on the ground, made of short pieces. */

import type { TerrainField } from "../terrain/field.ts";
import type { GroundMarks } from "./ground-marks.ts";

const ALONG = [
  [3, 0],
  [-3, 0],
  [0, 3],
  [0, -3],
] as const;

/** How high a ring has to hang that is not to run up and down the walls of a trench. */
export function rimAt(ground: TerrainField, x: number, z: number): number {
  const around = ALONG.map(([dx, dz]) => ground.heightAt(x + dx, z + dz));
  return Math.max(ground.heightAt(x, z), ...around);
}

/** A closed ring around a place, level where the ground is dug up. */
export function ring(
  marks: GroundMarks,
  ground: TerrainField,
  { x, z }: { x: number; z: number },
  radius: number,
  wide: number,
  hex: number,
): void {
  const rim = rimAt(ground, x, z);
  const count = Math.max(16, Math.round((2 * Math.PI * radius) / 0.45));
  const long = ((2 * Math.PI * radius) / count) * 1.06;
  for (let i = 0; i < count; i++) {
    const turn = (i / count) * 2 * Math.PI;
    const [px, pz] = [x + Math.sin(turn) * radius, z - Math.cos(turn) * radius];
    marks.add(px, pz, turn + Math.PI / 2, wide, long, hex, Math.max(ground.heightAt(px, pz), rim));
  }
}
