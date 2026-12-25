/**
 * Finds the turret and the gun of the generated vehicles. Their models come as
 * many loose pieces, so whole pieces are given to one part or another.
 */

import type * as THREE from "three";
import { Carriers, type Spot } from "../joints.ts";

export const BONES = 3;
export const [HULL, TURRET, GUN] = [0, 1, 2];

export interface Rig {
  /** The middle of the ring that the turret turns on. */
  ring: Spot;
  /** Where shots come out. */
  muzzle: Spot;
  /** How far a shot throws the gun back, in metres. */
  kick: number;
}

interface Measured extends Rig {
  /** Pieces that lie wholly above this belong to the turret... */
  above: number;
  /** ...and to the gun if they also reach further ahead than this. */
  ahead: number;
}

/** Measured on the models, in their own coordinates: metres, facing -z. */
const MEASURED: Record<string, Measured> = {
  heavy_vehicle: {
    above: 1.98,
    ahead: -1.2,
    ring: [0.01, 2, 0.42],
    muzzle: [0.07, 2.32, -2.45],
    kick: 0.38,
  },
};

/**
 * Adds the bones to the geometry. Returns nothing for a model without a turret,
 * which moves as one.
 */
export function giveParts(name: string, geometry: THREE.BufferGeometry): Rig | undefined {
  const rig = MEASURED[name];
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  const pieces = piecesOf(geometry);
  const reach = new Map<number, { low: number; front: number }>();
  pieces.forEach((piece, i) => {
    const { low, front } = reach.get(piece) ?? { low: Infinity, front: Infinity };
    reach.set(piece, { low: Math.min(low, at.getY(i)), front: Math.min(front, at.getZ(i)) });
  });
  pieces.forEach((piece, i) => {
    const { low, front } = reach.get(piece) ?? { low: 0, front: 0 };
    const turns = rig !== undefined && low > rig.above;
    carriers.add(turns ? (front < rig.ahead ? GUN : TURRET) : HULL, 1);
    carriers.finish(i);
  });
  carriers.attach(geometry);
  return rig;
}

/**
 * For every point, a number that all points of the same piece share. Points in
 * the same place are one, as the model repeats them along edges and seams.
 */
function piecesOf(geometry: THREE.BufferGeometry): number[] {
  const at = geometry.getAttribute("position");
  const first = new Map<string, number>();
  const next = Array.from({ length: at.count }, (_, i) => {
    const place = [at.getX(i), at.getY(i), at.getZ(i)].map((v) => v.toFixed(4)).join();
    const known = first.get(place) ?? i;
    first.set(place, known);
    return known;
  });
  const end = (from: number): number => {
    let i = from;
    while (next[i] !== i) {
      next[i] = next[next[i] ?? i] ?? i;
      i = next[i] ?? i;
    }
    return i;
  };
  const faces = geometry.getIndex()?.array ?? [];
  for (let t = 0; t < faces.length; t += 3) {
    const [a = 0, b = 0, c = 0] = [faces[t], faces[t + 1], faces[t + 2]];
    next[end(a)] = end(b);
    next[end(b)] = end(c);
  }
  return next.map((_, i) => end(i));
}
