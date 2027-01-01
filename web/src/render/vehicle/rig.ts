/**
 * The joints of vehicles. Of the older models it finds the turret, the gun and
 * the wheels: they come as loose pieces, and whole pieces are given to one part
 * or another.
 */

import * as THREE from "three";
import { Carriers, piecesOf, type Spot } from "../joints.ts";

export const [HULL, TURRET, GUN, ARM, DRUM] = [0, 1, 2, 3, 4];
/** A dish on the turret, for those who watch the sky. Nobody has an arm as well. */
export const DISH = DRUM;
/** The first of the wheels. The others follow, then the runs of the tracks, and then the legs. */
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
  /** For one with several barrels, which fire in turn: where shots come out of each. */
  muzzles?: readonly Spot[];
  /** How far a shot throws the gun back, in metres. */
  kick: number;
  /** Where the dish on the turret turns. */
  dish?: Spot;
  /** Which way a gun on the turret points, one long, if that is not straight ahead. */
  along?: Spot;
  wheels: readonly Wheel[];
  arm?: Arm;
  tracks?: Tracks;
  mount?: Mount;
  legs?: readonly Leg[];
}

/** For one that cuts with a drum. */
export interface Arm {
  joint: Spot;
  /** The middle of the drum. */
  drum: Spot;
  /** How much higher the arm is held while it has nothing to do, in radians. */
  raised: number;
  /** For a large one: how low the middle of the drum may come, in metres... */
  lowest?: number;
  /** ...how fast it turns, in radians per second... */
  rate?: number;
  /** ...and how close an enemy is that it gets ready for, in metres from its middle. */
  ready?: number;
}

/** Two belts of links, each with four runs that move on their own: bottom, back, top and front. */
export interface Tracks {
  /** How far they are from the middle of the machine. */
  half: number;
  /** The middles of their ends, and how far the links are from those. */
  high: number;
  front: number;
  rear: number;
  radius: number;
  /** Links at each end. */
  around: number;
}

/** What holds a gun that is raised to shoot. The gun is thrown back along itself. */
export interface Mount {
  joint: Spot;
  /** Which way the gun points while it is raised, one long. */
  along: Spot;
  /** How far it is lowered to drive, in radians. */
  packed: number;
}

/** It stands on the ground while the gun is set up. */
export interface Leg {
  joint: Spot;
  /** How far it is lifted to drive, in radians. */
  packed: number;
}

/** The length of one link. After so many metres a track looks as it did before. */
export const linkOf = ({ radius, around }: Pick<Tracks, "radius" | "around">): number =>
  (Math.PI * radius) / around;

const RUNS = 8;
export const runsFrom = (rig: Rig): number => WHEELS + rig.wheels.length;
export const legsFrom = (rig: Rig): number => runsFrom(rig) + (rig.tracks ? RUNS : 0);

/** How many bones it has. */
export const bonesIn = (rig: Rig | undefined): number =>
  rig ? legsFrom(rig) + (rig.legs?.length ?? 0) : WHEELS;

const NAMES: Partial<Record<string, number>> = {
  hull: HULL,
  turret: TURRET,
  gun: GUN,
  arm: ARM,
  drum: DRUM,
  dish: DISH,
};

/** Those of which there are several have a number: "wheel 0", "track 0" or "leg 0". */
export function boneNamed(rig: Rig, name: string): number | undefined {
  const [, kind, number] = /^(wheel|track|leg) (\d+)$/.exec(name) ?? [];
  if (!kind) return NAMES[name];
  const first = { wheel: () => WHEELS, track: runsFrom, leg: legsFrom }[kind];
  return first && first(rig) + Number(number);
}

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
