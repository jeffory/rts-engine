/**
 * Which way units are to look, drawn with the mouse: the button goes down where
 * they go, and is dragged the way they look there.
 */

import type { Spot } from "./right-button.ts";

/** Closer to where it began than this, a drag says nothing about a direction. */
export const TURNS_PX = 16;

/** A point on the ground. */
export interface Ground {
  x: number;
  z: number;
}

export interface FacingTarget {
  onPage(x: number, z: number): Spot | undefined;
  /** Beyond the map it goes on level with `from`. */
  groundPast(from: Ground, x: number, y: number): Ground | undefined;
}

/** The point to look towards, or nothing while the mouse is close to `from`. */
export function facing(target: FacingTarget, from: Ground, mouse: Spot): Ground | undefined {
  // The camera may have moved since the button went down.
  const start = target.onPage(from.x, from.z);
  if (start && Math.hypot(mouse.x - start.x, mouse.y - start.y) < TURNS_PX) return undefined;
  return target.groundPast(from, mouse.x, mouse.y);
}

/** In radians, clockwise from north. */
export function headingTo(from: Ground, to: Ground): number {
  return Math.atan2(to.x - from.x, from.z - to.z);
}
