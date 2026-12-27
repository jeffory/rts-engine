/**
 * What there is to see outside when something goes off inside a structure: dust
 * that comes out of its slits and its door, and never through walls or the roof.
 */

import * as THREE from "three";
import type { Opening, StructureKind } from "../sim/module.ts";
import type { Structure } from "../sim/structures.ts";
import type { Particle } from "./particles.ts";

const DUST = new THREE.Color(0xb8a27d);
const HAZE = new THREE.Color(0x8d7d66);
const SMOKE = new THREE.Color(0x65594a);
const GLOW = new THREE.Color(0xff9a3c).multiplyScalar(5);
/** The outside of the logs is this far in front of the walls in the data. */
const LOGS_M = 0.36;
/** Somebody's chest in the door. */
const CHEST_M = 1.05;

export interface Hole {
  x: number;
  y: number;
  z: number;
  /** Which way is out, with length 1. */
  out: { x: number; z: number };
  /** Metres to each side of its middle. */
  wide: number;
  high: number;
  door: boolean;
}

/** The slits of a structure where it stands, in the order of its ports, then the door. */
export function holesOf(
  kind: StructureKind,
  { x, z, heading, floor }: Pick<Structure, "x" | "z" | "heading" | "floor">,
): Hole[] {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  const hole = ([right, front, facesRight, facesFront]: Opening, door: boolean): Hole => {
    // Where people stand is a little in front of it.
    const out = (facesRight ? kind.width_cm : kind.depth_cm) / 200 + LOGS_M;
    const [r, f] = [
      facesRight ? facesRight * out : right / 100,
      facesRight ? front / 100 : facesFront * out,
    ];
    return {
      x: x + cos * r + sin * f,
      y: floor + (door ? CHEST_M : kind.port_height_cm / 100),
      z: z + sin * r - cos * f,
      out: { x: cos * facesRight + sin * facesFront, z: sin * facesRight - cos * facesFront },
      wide: door ? 0.4 : 0.35,
      high: door ? 0.7 : 0.14,
      door,
    };
  };
  const slits = kind.ports.map((port) => hole(port, false));
  return kind.door ? [...slits, hole(kind.door, true)] : slits;
}

/** `strength` is 1 for a hand grenade. */
export function dustFrom(
  holes: readonly Hole[],
  strength: number,
  random: () => number = Math.random,
): Particle[] {
  const around = (most: number) => (random() * 2 - 1) * most;
  const dust: Particle[] = [];
  for (const hole of holes) {
    const { x, y, z, out, wide, high, door } = hole;
    /** Somewhere in the hole, on its way out at this speed. */
    const puff = (
      speed: number,
      spread: number,
      up: number,
      rest: Omit<Particle, "at" | "speed">,
    ) => {
      const [along, side] = [around(wide), around(spread)];
      dust.push({
        at: [x - out.z * along, y + around(high), z + out.x * along],
        speed: [out.x * speed - out.z * side, up, out.z * speed + out.x * side],
        ...rest,
      });
    };
    puff(0, 0, 0, {
      seconds: 0.2,
      colour: GLOW,
      opacity: 1,
      size: (door ? 2.2 : 1.3) * Math.sqrt(strength),
      grows: 6,
      glows: true,
    });
    // The push that comes first, dark with smoke, so that it shows on sand.
    for (let i = 0; i < Math.round((door ? 26 : 12) * strength); i++) {
      puff((4 + 11 * random()) * Math.sqrt(strength), 1.6, 0.4 + around(0.7), {
        seconds: (1.1 + 1.3 * random()) * (0.6 + 0.4 * strength),
        colour: i % 3 === 0 ? HAZE : SMOKE,
        opacity: 0.62,
        size: door ? 0.9 : 0.55,
        grows: door ? 2.3 : 1.9,
        drag: 3.4,
        delay: 0.05 * random(),
      });
    }
    // What is left in there comes out after it, and hangs about. One has to see
    // through it who goes in.
    for (let i = 0; i < Math.round((door ? 9 : 6) * strength); i++) {
      puff(0.7 + 1.4 * random(), 0.5, 0.35 + 0.5 * random(), {
        seconds: (door ? 1.3 + 1.3 * random() : 2 + 2.4 * random()) * (0.6 + 0.4 * strength),
        colour: i % 2 === 0 ? DUST : HAZE,
        opacity: door ? 0.34 : 0.5,
        size: door ? 0.9 : 0.5,
        grows: 1.05,
        gravity: -0.12,
        drag: 0.9,
        delay: 0.12 + 1 * strength * random(),
      });
    }
  }
  return dust;
}
