/** Which part of the ground the camera sees. */

import * as THREE from "three";

const ray = new THREE.Vector3();

/**
 * Writes the x and z of the four points below the corners of the screen, on
 * level ground of some height, clockwise from the top left. Towards the horizon
 * they are as far away as the camera sees.
 */
export function footprint(lens: THREE.PerspectiveCamera, height: number, out: Float32Array): void {
  const { position } = lens;
  for (let i = 0; i < 4; i++) {
    ray.set(i === 1 || i === 2 ? 1 : -1, i < 2 ? 1 : -1, 0.5);
    ray.unproject(lens).sub(position).normalize();
    const reach = ray.y < 0 ? Math.min(lens.far, (height - position.y) / ray.y) : lens.far;
    out[2 * i] = position.x + ray.x * reach;
    out[2 * i + 1] = position.z + ray.z * reach;
  }
}
