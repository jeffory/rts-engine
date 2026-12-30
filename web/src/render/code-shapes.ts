/**
 * What all shapes need that are made in code: points and faces, and bones along
 * a curve. They take their surface from the picture of `brood.glb`, which has
 * more in it than the models there use.
 */

import * as THREE from "three";
import { hash } from "../terrain/noise.ts";

/** All in pixels. */
const PICTURE = { width: 2048, height: 3072 };
/** Bones that lie straight from left to right, one above the other. */
const BONES = { left: 1024, top: 1536, wide: 512, high: 64, count: 8 };

export const spot = (x: number, y: number) => [x / PICTURE.width, y / PICTURE.height] as const;
/** From -1 to 1, always the same for the same two numbers. */
export const vary = (a: number, b: number) => 2 * hash(a, b) - 1;

export class Mesh {
  readonly #position: number[] = [];
  readonly #uv: number[] = [];
  readonly #shade: number[] = [];
  readonly #faces: number[] = [];

  /** `shade` is how light it is there, compared to the picture. */
  point(x: number, y: number, z: number, [u, v]: readonly [number, number], shade = 1): number {
    this.#uv.push(u, v);
    this.#shade.push(shade);
    return this.#position.push(x, y, z) / 3 - 1;
  }

  /** Seen from outside, against the clock. */
  face(...three: readonly [number, number, number]): void {
    this.#faces.push(...three);
  }

  finish(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.#position, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.#uv, 2));
    geometry.setAttribute("shade", new THREE.Float32BufferAttribute(this.#shade, 1));
    geometry.setIndex(this.#faces);
    geometry.computeVertexNormals();
    return geometry;
  }
}

type Thick = readonly (readonly [at: number, radius: number])[];

/** A bone along a curve that lies in the plane of y and z. `like` says which one of the picture it shows. */
export function bone(
  curve: THREE.Curve<THREE.Vector3>,
  thick: Thick,
  [lengths, sides]: readonly [number, number],
  like: number,
): THREE.BufferGeometry {
  const mesh = new Mesh();
  const { left, top, wide, high, count } = BONES;
  const [place, way, out] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  // Every other one is seen from its other end.
  const turned = Math.floor(like / count) % 2 === 1;
  const across = (share: number) => left + 3 + (wide - 6) * (turned ? 1 - share : share);
  const down = (share: number) => top + (like % count) * high + 5 + (high - 10) * share;
  const rings = Array.from({ length: lengths + 1 }, (_, ring) => {
    const t = ring / lengths;
    curve.getPointAt(t, place);
    curve.getTangentAt(t, way);
    out.set(0, -way.z, way.y);
    // A little knotty, as no bone is even.
    const radius = between(thick, t) * (1 + 0.09 * vary(ring, 61 + like));
    return Array.from({ length: sides }, (_, i) => {
      const angle = (2 * Math.PI * i) / sides;
      const [x, o] = [radius * Math.cos(angle), radius * Math.sin(angle)];
      // Its back shows the same as its front.
      const v = 1 - Math.abs(1 - (2 * i) / sides);
      return mesh.point(
        place.x + x,
        place.y + o * out.y,
        place.z + o * out.z,
        spot(across(t), down(v)),
      );
    });
  });
  const end = curve.getPointAt(1).add(curve.getTangentAt(1).multiplyScalar(0.12));
  const tip = mesh.point(end.x, end.y, end.z, spot(across(1), down(0.5)));
  rings.forEach((ring, k) => {
    ring.forEach((here, i) => {
      const next = ring[(i + 1) % sides] ?? 0;
      const [above, beside] = [rings[k + 1]?.[i], rings[k + 1]?.[(i + 1) % sides]];
      if (above === undefined || beside === undefined) mesh.face(here, tip, next);
      else {
        mesh.face(here, above, beside);
        mesh.face(here, beside, next);
      }
    });
  });
  return mesh.finish();
}

function between(all: Thick, t: number): number {
  const next = all.findIndex(([at]) => at >= t);
  const [to, value] = all[next] ?? [1, 0];
  const [from, before] = all[next - 1] ?? [to - 1, value];
  return before + ((value - before) * (t - from)) / (to - from);
}
