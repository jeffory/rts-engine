/** Those who fly. The simulation has them on the ground like everybody else. */

import type { UnitKind } from "../sim/module.ts";
import type { TerrainField } from "../terrain/field.ts";

/** Metres from the ground to their middle. In `data/units.json` their eyes are as high. */
export const FLIES_M = 3;
/** The ground is looked at so far around them, so that they do not dive into every hole. */
const AROUND_M = 2.5;
/** The same for aircraft, which no roof comes near. */
export const SOARS_M = 12;
/** At least so far over the roof of a bunker, or a wall. */
const CLEARS_M = 1.2;

type Moves = Pick<UnitKind, "movement"> | undefined;

/** Whether they are up where only some weapons get at them. */
export const isHigh = (kind: Moves): boolean => kind?.movement === "fly";

/** Metres from the level that they keep to, or nothing for those on the ground. */
export const flightOf = (kind: Moves): number | undefined =>
  isHigh(kind) ? SOARS_M : kind?.movement === "hover" ? FLIES_M : undefined;

/** The height that they keep their distance from: over trenches and craters that of the edges. */
export function flownOver(
  ground: Pick<TerrainField, "bridged" | "heightAt">,
  x: number,
  z: number,
): number {
  const beside = [
    [AROUND_M, 0],
    [-AROUND_M, 0],
    [0, AROUND_M],
    [0, -AROUND_M],
  ].reduce((sum, [dx = 0, dz = 0]) => sum + ground.bridged(x + dx, z + dz), 0);
  return Math.max(ground.bridged(x, z), beside / 4, ground.heightAt(x, z) + CLEARS_M - FLIES_M);
}
