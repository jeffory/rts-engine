/**
 * Finds the turret and the gun of the generated vehicles. Where their models
 * come as loose pieces, whole pieces are given to one part or another. A gun
 * that is one with the roof is taken off it triangle by triangle.
 */

import * as THREE from "three";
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
  /** What lies wholly above this belongs to the turret... */
  above: number;
  /** ...unless it reaches further back than this... */
  behind?: number;
  /** ...and to the gun if it also reaches further ahead than this. */
  ahead: number;
  /** Whether that is asked of each triangle, as the gun is not a loose piece. */
  fused?: boolean;
}

/** Measured on the models, in their own coordinates: metres, facing -z. */
const MEASURED: Record<string, Measured> = {
  light_vehicle: {
    // Through the post that the gun stands on. The luggage is as high.
    above: 2.4,
    behind: 0.95,
    // All of it, as the gun and its mount are one and jump together.
    ahead: Number.POSITIVE_INFINITY,
    fused: true,
    ring: [0.105, 2.4, -0.145],
    muzzle: [0.03, 2.84, -1.95],
    kick: 0.07,
  },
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
  const faces = Array.from(geometry.getIndex()?.array ?? []);
  const pieces = rig?.fused ? undefined : piecesOf(at, faces);

  // How far each piece or each triangle reaches.
  const groupOf = (corner: number) =>
    pieces ? (pieces[faces[corner] ?? 0] ?? 0) : Math.floor(corner / 3);
  const reach = new Map<number, { low: number; front: number; back: number }>();
  faces.forEach((i, corner) => {
    const group = groupOf(corner);
    const known = reach.get(group) ?? { low: Infinity, front: Infinity, back: -Infinity };
    reach.set(group, {
      low: Math.min(known.low, at.getY(i)),
      front: Math.min(known.front, at.getZ(i)),
      back: Math.max(known.back, at.getZ(i)),
    });
  });
  const bones = faces.map((_, corner) => {
    const group = reach.get(groupOf(corner));
    if (!rig || !group || group.low <= rig.above) return HULL;
    if (group.back > (rig.behind ?? Number.POSITIVE_INFINITY)) return HULL;
    return group.front < rig.ahead ? GUN : TURRET;
  });

  const carriedBy = part(geometry, faces, bones);
  const carriers = new Carriers(carriedBy.length);
  carriedBy.forEach((bone, i) => {
    carriers.add(bone, 1);
    carriers.finish(i);
  });
  carriers.attach(geometry);
  return rig;
}

/**
 * Gives points that are shared by two parts to one of them, and a copy to the
 * other. Returns the bone of every point.
 */
function part(
  geometry: THREE.BufferGeometry,
  faces: readonly number[],
  bones: readonly number[],
): number[] {
  const count = geometry.getAttribute("position").count;
  const owner: (number | undefined)[] = Array.from({ length: count }, () => undefined);
  const source = Array.from({ length: count }, (_, i) => i);
  const copies = new Map<string, number>();
  const index = faces.map((i, corner) => {
    const bone = bones[corner] ?? HULL;
    owner[i] ??= bone;
    if (owner[i] === bone) return i;
    const known = copies.get(`${i} ${bone}`);
    if (known !== undefined) return known;
    copies.set(`${i} ${bone}`, source.length);
    owner.push(bone);
    source.push(i);
    return source.length - 1;
  });
  if (copies.size > 0) {
    for (const [name, old] of Object.entries(geometry.attributes)) {
      const size = old.itemSize;
      const numbers = source.flatMap((i) =>
        Array.from({ length: size }, (_, k) => old.getComponent(i, k)),
      );
      geometry.setAttribute(name, new THREE.Float32BufferAttribute(numbers, size));
    }
    geometry.setIndex(index);
  }
  return owner.map((bone) => bone ?? HULL);
}

/**
 * For every point, a number that all points of the same piece share. Points in
 * the same place are one, as the model repeats them along edges and seams.
 */
function piecesOf(
  at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  faces: readonly number[],
): number[] {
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
  for (let t = 0; t < faces.length; t += 3) {
    const [a = 0, b = 0, c = 0] = [faces[t], faces[t + 1], faces[t + 2]];
    next[end(a)] = end(b);
    next[end(b)] = end(c);
  }
  return next.map((_, i) => end(i));
}
