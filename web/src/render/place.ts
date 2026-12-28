/** Where things stand on the ground, and how they tilt with it. */

import * as THREE from "three";
import type { TerrainField } from "../terrain/field.ts";
import type { Standing } from "./figures.ts";
import { step } from "./joints.ts";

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
  const slope = { climb: 0, bank: 0 };
  const here = ground.belowWreck(x, z);
  let y = here;
  if (footing > 0) {
    const at = (dx: number, dz: number) => {
      const there = ground.belowWreck(x + dx * footing, z + dz * footing);
      return Math.abs(there - here) > wall ? here : there;
    };
    const [front, rear] = [at(sin, -cos), at(-sin, cos)];
    const [left, right] = [at(-cos, -sin), at(cos, sin)];
    slope.climb = (share * (front - rear)) / (2 * footing);
    slope.bank = (share * (right - left)) / (2 * footing);
    y += share * ((front + rear + left + right) / 4 - y);
  }
  tilt(out, slope, heading, x, y + above, z);
}

/** Metres up for each metre ahead and to the right. */
export interface Slope {
  climb: number;
  bank: number;
}

/** Puts something in a place, tilted like a slope. */
export function tilt(
  out: THREE.Matrix4,
  { climb, bank }: Slope,
  heading: number,
  x: number,
  y: number,
  z: number,
): void {
  // Facing is -back, and north is -z.
  back.set(-Math.sin(heading), -climb, Math.cos(heading));
  side.set(Math.cos(heading), bank, Math.sin(heading));
  up.crossVectors(back, side).normalize();
  side.crossVectors(up, back).normalize();
  back.crossVectors(side, up);
  out.makeBasis(side, up, back).setPosition(x, y, z);
}

/** Steeper than this and nobody could hold on. */
export const STEEPEST = 1;

type Around = (right: number, ahead: number) => number;

/** How much higher the ground is to the right and ahead of someone than where they stand. */
export function around(
  ground: Pick<TerrainField, "heightAt">,
  heading: number,
  x: number,
  z: number,
  here = ground.heightAt(x, z),
): Around {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  return (right, ahead) =>
    ground.heightAt(x + right * cos + ahead * sin, z + right * sin - ahead * cos) - here;
}

/**
 * Stands someone upright, whatever the slope, so that a step is as long on the
 * ground as in their pose. Returns the ground for their feet, which follow it up
 * to some height from the slope that they are on, and beyond the other that is a
 * wall.
 */
export function standOn(
  out: THREE.Matrix4,
  ground: Pick<TerrainField, "belowWreck" | "heightAt">,
  { x, z, above, heading, level }: Standing,
  { climb, bank }: Slope,
  follows: number,
  wall: number,
): Around {
  place(out, ground, { footing: 0 }, heading, x, above, z);
  if (level) return () => 0;
  const higher = around(ground, heading, x, z, ground.belowWreck(x, z) + above);
  return (right, ahead) => {
    const slope = climb * ahead + bank * right;
    const off = higher(right, ahead) - slope;
    return slope + off * (1 - step(follows, wall, Math.abs(off)));
  };
}

/**
 * The slope for a long body, by the height of the ground around it. Walls
 * beside it do not count. It goes `over` those ahead and behind, or not.
 */
export function incline(ground: Around, reach: number, over = true): Slope {
  const beside = (height: number) => (Math.abs(height) > WALL_M ? 0 : height);
  const along = over ? (height: number) => height : beside;
  const climb = (along(ground(0, reach)) - along(ground(0, -reach))) / (2 * reach);
  const bank = (beside(ground(reach, 0)) - beside(ground(-reach, 0))) / (2 * reach);
  return { climb: Math.max(-STEEPEST, Math.min(STEEPEST, climb)), bank };
}

/**
 * How much higher the ground is than something placed by `matrix`, to its right
 * and ahead. Walls count less the higher they are, and soon not at all.
 */
export function uneven(matrix: THREE.Matrix4, ground: Pick<TerrainField, "heightAt">): Around {
  return (right, ahead) => {
    point.set(right, 0, -ahead).applyMatrix4(matrix);
    const higher = ground.heightAt(point.x, point.z) - point.y;
    const wall = Math.min(1, Math.max(0, (Math.abs(higher) - 0.7 * WALL_M) / (0.6 * WALL_M)));
    return higher * (1 - wall);
  };
}

const point = new THREE.Vector3();

/**
 * The same for the feet of someone, who does not follow walls. `share` says how
 * much of the rest counts.
 */
export function underfoot(
  ground: Pick<TerrainField, "heightAt">,
  heading: number,
  x: number,
  z: number,
  share: number,
): Around {
  if (share === 0) return () => 0;
  const higher = around(ground, heading, x, z);
  return (right, ahead) => {
    const step = higher(right, ahead);
    return Math.abs(step) > WALL_M ? 0 : share * step;
  };
}
