/** What moves on those who fly. Their models come with a mesh for each part, by name. */

import type * as THREE from "three";
import { Carriers, type Spot, step } from "../joints.ts";

export const BODY = 0;
/** Of each wing, left and then right: what is next to the body, and what is beyond its wrist. */
const WINGS = 4;

/** Measured on the models, in their own coordinates: metres, facing -z. */
export interface Flier {
  /** What its engines turn about. They point up while it hovers. */
  pods?: readonly Spot[];
  /** The middles of its rotors. */
  rotors?: readonly Spot[];
  /** The joints of its right wing. The left one is the same. */
  wing?: { shoulder: Spot; wrist: Spot };
  /** Where its shots come out, in turn. */
  muzzles: readonly Spot[];
}

export const FLIERS: Readonly<Record<string, Flier>> = {
  gunship: {
    pods: [-2.28, 2.28].map((x) => [x, 1.5, 0.1]),
    muzzles: [-1.6, 1.6].map((x) => [x, 0.64, -1.4]),
  },
  lifter: {
    rotors: [
      [-2.35, 3.46, -1.45],
      [2.35, 3.32, -1.45],
    ],
    // From its tray, which is on the left.
    muzzles: [[-0.95, 0.2, -1.5]],
  },
  flock: {
    wing: { shoulder: [0.1, 0.68, 0.02], wrist: [0.62, 0.64, 0] },
    muzzles: [[0, 0.72, -0.8]],
  },
};

export const bonesIn = ({ pods = [], rotors = [], wing }: Flier): number =>
  1 + pods.length + rotors.length + (wing ? WINGS : 0);

/** The bone for a mesh, such as `body` or `rotor 1`. None has both pods and rotors. */
export function boneNamed(name: string): number | undefined {
  if (name === "body") return BODY;
  const [, number] = /^(?:pod|rotor) (\d)$/.exec(name) ?? [];
  return number === undefined ? undefined : 1 + Number(number);
}

/** Lets the wings of a model in one piece bend at their shoulders and their wrists. */
export function giveWings(geometry: THREE.BufferGeometry): void {
  const at = geometry.getAttribute("position");
  const carriers = new Carriers(at.count);
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const out = Math.abs(x);
    // Its skull and its legs are as far from the middle as its shoulders.
    const clear = step(0.18, 0.26, out);
    const near = Math.max(clear, step(0.42, 0.56, y) * step(-0.14, -0.04, z));
    const wing = step(0.05, 0.18, out) * near;
    const hand = wing * step(0.5, 0.74, out);
    const first = x < 0 ? 1 : 3;
    carriers.add(BODY, 1 - wing);
    carriers.add(first, wing - hand);
    carriers.add(first + 1, hand);
    carriers.finish(i);
  }
  carriers.attach(geometry);
}
