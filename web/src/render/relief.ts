/** Finds out how something comes to lie that has fallen on something else. */

import * as THREE from "three";

const UP = new THREE.Vector3(0, 1, 0);
const CELL_M = 0.4;
const REACH_M = 12;

/** How high the base is at each place, for what comes to lie on it. */
export class Relief {
  readonly #side = Math.ceil((2 * REACH_M) / CELL_M);
  readonly #high = new Float32Array(this.#side * this.#side);

  /** Takes the corners of triangles. */
  constructor(corners: readonly THREE.Vector3[]) {
    for (let t = 0; t < corners.length; t += 3) {
      const [a, b, c] = [corners[t], corners[t + 1], corners[t + 2]];
      if (!a || !b || !c) continue;
      const steps = Math.ceil((2 * Math.max(a.distanceTo(b), a.distanceTo(c))) / CELL_M) + 1;
      for (let i = 0; i <= steps; i++) {
        for (let k = 0; k <= steps - i; k++) {
          const [u, v] = [i / steps, k / steps];
          const at = this.#cell(
            a.x + u * (b.x - a.x) + v * (c.x - a.x),
            a.z + u * (b.z - a.z) + v * (c.z - a.z),
          );
          const y = a.y + u * (b.y - a.y) + v * (c.y - a.y);
          this.#high[at] = Math.max(this.#high[at] ?? 0, y);
        }
      }
    }
  }

  #cell(x: number, z: number): number {
    const one = (v: number) =>
      Math.min(this.#side - 1, Math.max(0, Math.floor((v + REACH_M) / CELL_M)));
    return one(z) * this.#side + one(x);
  }

  /** How something long that falls one way comes to lie as low as it can. */
  rest(
    points: readonly THREE.Vector3[],
    pivot: THREE.Vector3,
    up: THREE.Vector3,
    way: THREE.Vector3,
  ): { falls: THREE.Quaternion; drop: THREE.Vector3 } {
    let best = { falls: new THREE.Quaternion(), drop: new THREE.Vector3() };
    let lowest = Number.POSITIVE_INFINITY;
    const point = new THREE.Vector3();
    for (let pitch = -32; pitch <= 24; pitch += 2) {
      const angle = THREE.MathUtils.degToRad(pitch);
      const lies = way.clone().multiplyScalar(Math.cos(angle)).addScaledVector(UP, Math.sin(angle));
      const falls = new THREE.Quaternion().setFromUnitVectors(up, lies);
      // Off its stump.
      const drop = way.clone().multiplyScalar(0.7);
      let [room, middle] = [Number.POSITIVE_INFINITY, 0];
      for (const at of points) {
        point.copy(at).sub(pivot).applyQuaternion(falls).add(pivot).add(drop);
        room = Math.min(room, point.y - (this.#high[this.#cell(point.x, point.z)] ?? 0));
        middle += point.y / points.length;
      }
      // It digs in a little.
      drop.y = -room - 0.25;
      if (middle + drop.y >= lowest) continue;
      [lowest, best] = [middle + drop.y, { falls, drop }];
    }
    return best;
  }
}
