/** What soldiers and creatures have in common: bones, and points that bones carry. */

import * as THREE from "three";

export type Spot = readonly [x: number, y: number, z: number];

/** From 0 to 1 between two values, slowly at both ends. */
export const step = (from: number, to: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Decides for every point of a surface which bones carry it, and how much. */
export class Carriers {
  readonly #ids: Float32Array;
  readonly #shares: Float32Array;
  readonly #point = new Map<number, number>();

  constructor(points: number) {
    this.#ids = new Float32Array(points * 4);
    this.#shares = new Float32Array(points * 4);
  }

  /** For the point that is next. */
  add(bone: number, amount: number): void {
    if (amount > 0) this.#point.set(bone, (this.#point.get(bone) ?? 0) + amount);
  }

  /** The four bones that carry most of a point get all of it. */
  finish(point: number): void {
    const most = [...this.#point].sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = most.reduce((total, [, amount]) => total + amount, 0);
    most.forEach(([bone, amount], k) => {
      this.#ids[point * 4 + k] = bone;
      this.#shares[point * 4 + k] = amount / sum;
    });
    this.#point.clear();
  }

  /** The bone that carries at least so much of a point, if there is one. */
  main(point: number, least: number): number | undefined {
    return (this.#shares[point * 4] ?? 0) < least ? undefined : this.#ids[point * 4];
  }

  attach(geometry: THREE.BufferGeometry): void {
    geometry.setAttribute("boneIds", new THREE.BufferAttribute(this.#ids, 4));
    geometry.setAttribute("boneShares", new THREE.BufferAttribute(this.#shares, 4));
  }
}

/**
 * For every point, a number that all points of the same piece share. Points in
 * the same place are one, as the model repeats them along edges and seams. What
 * is not `among` them does not join pieces.
 */
export function piecesOf(
  at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
  faces: readonly number[],
  among: (point: number) => boolean = () => true,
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
  const join = (a = 0, b = 0) => {
    if (among(a) && among(b)) next[end(a)] = end(b);
  };
  for (let t = 0; t < faces.length; t += 3) {
    join(faces[t], faces[t + 1]);
    join(faces[t + 1], faces[t + 2]);
    join(faces[t + 2], faces[t]);
  }
  return next.map((_, i) => end(i));
}

const [ahead, sideways, square] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/** Puts a bone that lies along the x axis between two joints. */
export function along(
  out: THREE.Matrix4,
  from: THREE.Vector3,
  to: THREE.Vector3,
  axis: THREE.Vector3,
): THREE.Matrix4 {
  ahead.subVectors(to, from).normalize();
  sideways.copy(axis).addScaledVector(ahead, -axis.dot(ahead)).normalize();
  square.crossVectors(ahead, sideways);
  return out.makeBasis(ahead, sideways, square).setPosition(from);
}

const euler = new THREE.Euler();
const [shift, turn] = [new THREE.Matrix4(), new THREE.Matrix4()];

/**
 * out = out · (turn about a joint, then move). Leaning forward, turning right
 * and rolling right are positive.
 */
export function hinge(
  out: THREE.Matrix4,
  [x, y, z]: Spot,
  pitch: number,
  yaw: number,
  roll: number,
  move: Spot = [0, 0, 0],
  order: THREE.EulerOrder = "YXZ",
): void {
  out.multiply(shift.makeTranslation(x + move[0], y + move[1], z + move[2]));
  out.multiply(turn.makeRotationFromEuler(euler.set(-pitch, -yaw, -roll, order)));
  out.multiply(shift.makeTranslation(-x, -y, -z));
}

/** Numbers that `writeBones` writes for each bone: three rows of four. */
export const NUMBERS_PER_BONE = 12;

export function writeBones(
  out: Float32Array,
  offset: number,
  bones: readonly THREE.Matrix4[],
): void {
  bones.forEach(({ elements }, bone) => {
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 4; column++) {
        out[offset + bone * NUMBERS_PER_BONE + row * 4 + column] = elements[column * 4 + row] ?? 0;
      }
    }
  });
}
