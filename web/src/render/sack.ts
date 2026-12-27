/** One sack of earth, which many of the same make a wall of. */

import * as THREE from "three";

const BURLAP = new THREE.Color(0x857a5c);

/** One metre long, high and deep. It gets its size where it lies. */
export function sackGeometry(): THREE.BufferGeometry {
  const sack = new THREE.SphereGeometry(0.5, 6, 4);
  const position = sack.getAttribute("position");
  // Fuller than a ball, as others lie on it.
  const full = (v: number) => Math.sign(v) * Math.sqrt(Math.abs(v) * 2) * 0.5;
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    position.setXYZ(i, full(x), full(y), full(z));
  }
  sack.computeVertexNormals();
  const colours = new Float32Array(position.count * 3);
  for (let i = 0; i < colours.length; i += 3) BURLAP.toArray(colours, i);
  sack.setAttribute("color", new THREE.BufferAttribute(colours, 3));
  sack.deleteAttribute("uv");
  return sack;
}
