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

/** Where the ground changes more than this below a ring, it is a trench and not a slope. */
const DUG_M = 1;

/** A closed ring around a place. It lies on the ground, and level across a trench. */
export function ring(
  marks: GroundMarks,
  ground: TerrainField,
  { x, z }: { x: number; z: number },
  radius: number,
  wide: number,
  hex: number,
): void {
  const count = Math.max(16, Math.round((2 * Math.PI * radius) / 0.45));
  const long = ((2 * Math.PI * radius) / count) * 1.06;
  const pieces = Array.from({ length: count }, (_, i) => {
    const turn = (i / count) * 2 * Math.PI;
    const [px, pz] = [x + Math.sin(turn) * radius, z - Math.cos(turn) * radius];
    return { px, pz, turn, y: ground.heightAt(px, pz) };
  });
  const heights = [ground.heightAt(x, z), rimAt(ground, x, z), ...pieces.map(({ y }) => y)];
  const top = Math.max(...heights);
  const level = top - Math.min(...heights) > DUG_M;
  for (const { px, pz, turn, y } of pieces) {
    marks.add(px, pz, turn + Math.PI / 2, wide, long, hex, level ? top : y);
  }
}
