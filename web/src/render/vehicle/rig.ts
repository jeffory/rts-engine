/**
 * Finds the turret, the gun and the wheels of the generated vehicles. Their
 * models come as loose pieces, and whole pieces are given to one part or another.
 */

import * as THREE from "three";
import { Carriers, piecesOf, type Spot } from "../joints.ts";

export const [HULL, TURRET, GUN, ARM, DRUM] = [0, 1, 2, 3, 4];
/** The first of the wheels. The others follow. */
export const WHEELS = 5;

export interface Wheel {
  middle: Spot;
  radius: number;
  steers: boolean;
}

export interface Rig {
  /** The middle of the ring that the turret turns on. */
  ring: Spot;
  /** Where shots come out. */
  muzzle: Spot;
  /** How far a shot throws the gun back, in metres. */
  kick: number;
  wheels: readonly Wheel[];
  /** For one that cuts with a drum: where its arm is held, and the middle of the drum. */
  arm?: { joint: Spot; drum: Spot };
}

/** One that is built from blocks, with its bones. */
export interface Machine {
  geometry: THREE.BufferGeometry;
  rig: Rig;
}

/** How many bones it has. */
export const bonesIn = (rig: Rig | undefined): number => WHEELS + (rig?.wheels.length ?? 0);

interface Measured extends Rig {
  /** What lies wholly above this belongs to the turret... */
  above: number;
  /** ...unless it reaches further back than this... */
  behind?: number;
  /** ...and to the gun if it also reaches further ahead than this. */
  ahead: number;
}

/** Measured on the models, in their own coordinates: metres, facing -z. */
const MEASURED: Record<string, Measured> = {
  light_vehicle: {
    above: 1.95,
    // The lid over the engine is as high as the floor of the turret.
    behind: 1.6,
    ahead: -0.9,
    ring: [0.01, 1.96, 0.6],
    muzzle: [-0.02, 2.4, -1.18],
    kick: 0.12,
    wheels: [
      { middle: [-1.2, 0.69, -1.16], radius: 0.69, steers: true },
      { middle: [1.2, 0.69, -1.16], radius: 0.69, steers: true },
      { middle: [-1.2, 0.69, 1.25], radius: 0.69, steers: false },
      { middle: [1.2, 0.69, 1.25], radius: 0.69, steers: false },
    ],
  },
  heavy_vehicle: {
    above: 1.77,
    ahead: -1.2,
    ring: [0, 1.78, 0.5],
    muzzle: [-0.01, 2.01, -2.39],
    kick: 0.38,
    // Between the skirts and the tracks nobody sees them turn.
    wheels: [],
  },
};

/** How far a piece reaches. */
interface Reach {
  low: THREE.Vector3;
  high: THREE.Vector3;
}

/**
 * Adds the bones to the geometry. Returns nothing for a model that nobody
 * measured, which moves as one.
 */
export function giveParts(name: string, geometry: THREE.BufferGeometry): Rig | undefined {
  const rig = MEASURED[name];
  const at = geometry.getAttribute("position");
  const pieces = piecesOf(at, Array.from(geometry.getIndex()?.array ?? []));
  const reach = new Map<number, Reach>();
  const point = new THREE.Vector3();
  pieces.forEach((piece, i) => {
    point.fromBufferAttribute(at, i);
    const known = reach.get(piece) ?? { low: point.clone(), high: point.clone() };
    known.low.min(point);
    known.high.max(point);
    reach.set(piece, known);
  });
  const carriers = new Carriers(at.count);
  pieces.forEach((piece, i) => {
    const known = reach.get(piece);
    carriers.add(rig && known ? boneOf(rig, known) : HULL, 1);
    carriers.finish(i);
  });
  carriers.attach(geometry);
  return rig;
}

function boneOf(rig: Measured, { low, high }: Reach): number {
  const wheel = rig.wheels.findIndex(({ middle: [x, y, z], radius }) => {
    const off = Math.hypot((low.y + high.y) / 2 - y, (low.z + high.z) / 2 - z);
    return x > low.x && x < high.x && off < 0.05 && high.y - low.y <= 2.1 * radius;
  });
  if (wheel >= 0) return WHEELS + wheel;
  if (low.y <= rig.above || high.z > (rig.behind ?? Number.POSITIVE_INFINITY)) return HULL;
  return low.z < rig.ahead ? GUN : TURRET;
}
