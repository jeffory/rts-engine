/** Where things stand on the ground, and how they tilt with it. */

import * as THREE from "three";
import type { TerrainField } from "../terrain/field.ts";

/** Steps higher than this are walls. Neither a foot nor a body follows them. */
export const WALL_M = 0.6;

const [side, up, back] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

interface Stance {
  /** Half the distance between the points it rests on. 0 stays upright. */
  footing: number;
  /** How much of the slope it follows, from 0 to 1. All of it if not given. */
  share?: number;
  /** Points higher or lower by more than this do not count. */
  wall?: number;
}

/** Stands something on the ground, tilted to match the slope if it has a footing. */
export function place(
  out: THREE.Matrix4,
  ground: Pick<TerrainField, "belowWreck">,
  { footing, share = 1, wall = Number.POSITIVE_INFINITY }: Stance,
  heading: number,
  x: number,
  above: number,
  z: number,
): void {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  // Facing is -back, and north is -z.
  back.set(-sin, 0, cos);
  side.set(cos, 0, sin);
  const here = ground.belowWreck(x, z);
  let y = here;
  if (footing > 0) {
    const at = (dx: number, dz: number) => {
      const there = ground.belowWreck(x + dx * footing, z + dz * footing);
      return Math.abs(there - here) > wall ? here : there;
    };
    const [front, rear] = [at(sin, -cos), at(-sin, cos)];
    const [left, right] = [at(-cos, -sin), at(cos, sin)];
    back.y = (share * (rear - front)) / (2 * footing);
    side.y = (share * (right - left)) / (2 * footing);
    y += share * ((front + rear + left + right) / 4 - y);
  }
  up.crossVectors(back, side).normalize();
  side.crossVectors(up, back).normalize();
  back.crossVectors(side, up);
  out.makeBasis(side, up, back).setPosition(x, y + above, z);
}

/**
 * How far the ground is up or down at some distance to the right and ahead of
 * someone. `share` says how much of that counts.
 */
export function underfoot(
  ground: Pick<TerrainField, "heightAt">,
  heading: number,
  x: number,
  z: number,
  share: number,
): (right: number, ahead: number) => number {
  if (share === 0) return () => 0;
  const [sin, cos, here] = [Math.sin(heading), Math.cos(heading), ground.heightAt(x, z)];
  return (right, ahead) => {
    const there = ground.heightAt(x + right * cos + ahead * sin, z + right * sin - ahead * cos);
    return Math.abs(there - here) > WALL_M ? 0 : share * (there - here);
  };
}
