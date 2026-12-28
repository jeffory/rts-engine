/** Light that is painted on, for shapes that no light falls on. */

import * as THREE from "three";

/** Gives each point a grey, by how much it faces up: from -1 to 1. */
export function shaded(
  shape: THREE.BufferGeometry,
  light: (up: number) => number,
): THREE.BufferGeometry {
  const normal = shape.getAttribute("normal");
  const colours = Array.from({ length: normal.count }, (_, i) => light(normal.getY(i)));
  const three = colours.flatMap((much) => [much, much, much]);
  return shape.setAttribute("color", new THREE.Float32BufferAttribute(three, 3));
}
