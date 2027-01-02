/** How what grows out of the ground lies on it, and the earth that it lifts around itself. */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";
import type { Earth, Ground, Lie, Spot } from "./moving-model.ts";

const ORIGIN: Spot = { x: 0, z: 0, heading: 0 };
/** Nothing is lifted further than this because of a bump. */
const MOST_LIFT_M = 0.45;
const SPOKES = 48;
/** Rings of the earth around it, as metres from the edge of the base. */
const SKIRT = [-1.1, -0.1, 0.55, 1.4];

/** How far the base is, from 0 to 1. One sees soon that something is about to grow. */
export const spread = (t: number) => Math.sin((Math.PI / 2) * Math.min(1, Math.max(0, t)));

export interface Swelling {
  /** From its middle to its edge. */
  rim: number;
  /** How high its edge stands over the ground. */
  heap: number;
  /** How much of it is built when its base is as wide as it gets. */
  spreads: number;
}

/** How it lies on uneven ground: along the slope, and nowhere below a bump. */
export function lieAlong(rim: number, ground: Ground, spot = ORIGIN): Lie {
  const [sin, cos] = [Math.sin(spot.heading), Math.cos(spot.heading)];
  const heights: [x: number, z: number, high: number][] = [];
  for (const share of [0, 0.3, 0.55, 0.8, 1]) {
    const count = share === 0 ? 1 : 16;
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count;
      const [x, z] = [share * rim * Math.cos(angle), share * rim * Math.sin(angle)];
      heights.push([x, z, ground(spot.x + cos * x - sin * z, spot.z + sin * x + cos * z)]);
    }
  }
  let [sum, alongX, alongZ, square] = [0, 0, 0, 0];
  for (const [x, z, high] of heights) {
    sum += high;
    alongX += x * high;
    alongZ += z * high;
    square += x * x;
  }
  const lie = { high: sum / heights.length, x: alongX / square, z: alongZ / square };
  const bump = heights.reduce(
    (most, [x, z, high]) => Math.max(most, high - lie.high - lie.x * x - lie.z * z),
    0,
  );
  return { ...lie, high: lie.high + Math.min(MOST_LIFT_M, bump) };
}

export class EarthSkirt implements Earth {
  readonly #swelling: Swelling;

  constructor(swelling: Swelling) {
    this.#swelling = swelling;
  }

  skirt(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    const count = SPOKES * SKIRT.length;
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * count), 3));
    geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(3 * count), 3));
    const soil = new Uint8Array(4 * count);
    for (let i = 0; i < count; i++) soil[4 * i] = 170 + 60 * hash(i, 77);
    geometry.setAttribute("soil", new THREE.BufferAttribute(soil, 4, true));
    geometry.setAttribute("cover", new THREE.BufferAttribute(new Uint8Array(4 * count), 4, true));
    const faces: number[] = [];
    for (let ring = 1; ring < SKIRT.length; ring++) {
      for (let i = 0; i < SPOKES; i++) {
        const [a, b] = [ring * SPOKES + i, ring * SPOKES + ((i + 1) % SPOKES)];
        faces.push(a - SPOKES, b - SPOKES, a, b - SPOKES, b, a);
      }
    }
    geometry.setIndex(faces);
    return geometry;
  }

  drape(
    geometry: THREE.BufferGeometry,
    grown: number,
    lie: Lie,
    ground: Ground,
    spot = ORIGIN,
  ): void {
    const { rim, spreads, heap } = this.#swelling;
    const wide = spread(grown / spreads);
    const [sin, cos] = [Math.sin(spot.heading), Math.cos(spot.heading)];
    const at = geometry.getAttribute("position");
    SKIRT.forEach((from, ring) => {
      for (let i = 0; i < SPOKES; i++) {
        const angle = (2 * Math.PI * i) / SPOKES;
        const rough = 2 * hash(i, 31 + ring) - 1;
        const out = (0.15 + 0.85 * wide) * rim + (0.3 + 0.7 * wide) * from + 0.14 * rough;
        const [x, z] = [out * Math.cos(angle), out * Math.sin(angle)];
        const [mapX, mapZ] = [spot.x + cos * x - sin * z, spot.z + sin * x + cos * z];
        const real = ground(mapX, mapZ);
        const own = lie.high + lie.x * x + lie.z * z + heap * wide - 0.5 * (1 - wide);
        const y =
          ring < 2
            ? own + (ring === 0 ? -0.1 : 0.08 * rough)
            : ring === 2
              ? real + 0.45 * Math.max(0, own - real) + 0.05 * rough - 0.1 * (1 - wide)
              : real - 0.18;
        at.setXYZ(ring * SPOKES + i, mapX, y, mapZ);
      }
    });
    at.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
}
