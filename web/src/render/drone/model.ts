/**
 * The drone as a few boxes: a wide chest on four short legs, with a lid in two
 * halves. It stands in until there is a `drone.glb` among the models.
 */

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const COLOURS = { chest: 0x958d68, lid: 0x5f5c4a, leg: 0x6b664c, lamp: 0xe8dfc0 } as const;
type Colour = keyof typeof COLOURS;
const NAMES = Object.keys(COLOURS) as Colour[];

/** From one corner to the other, in metres, facing -z. It is `less` wide and long below. */
function box(
  colour: Colour,
  [x0, y0, z0]: readonly number[],
  [x1, y1, z1]: readonly number[],
  less: readonly [wide: number, front: number, back: number] = [0, 0, 0],
): THREE.BufferGeometry {
  const [w, h, d] = [(x1 ?? 0) - (x0 ?? 0), (y1 ?? 0) - (y0 ?? 0), (z1 ?? 0) - (z0 ?? 0)];
  const made = new THREE.BoxGeometry(w, h, d);
  const at = made.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    if (at.getY(i) > 0) continue;
    at.setX(i, at.getX(i) - Math.sign(at.getX(i)) * less[0]);
    at.setZ(i, at.getZ(i) + (at.getZ(i) < 0 ? less[1] : -less[2]));
  }
  made.translate((x0 ?? 0) + w / 2, (y0 ?? 0) + h / 2, (z0 ?? 0) + d / 2);
  made.computeVertexNormals();
  const uv = made.getAttribute("uv");
  const u = (NAMES.indexOf(colour) + 0.5) / NAMES.length;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, u, 0.5);
  return made;
}

export function drawDrone(): { geometry: THREE.BufferGeometry; map: THREE.Texture } {
  const parts = [box("chest", [-0.46, 0.42, -0.58], [0.46, 0.86, 0.56], [0.13, 0.22, 0.12])];
  for (const side of [-1, 1]) {
    const [near, far] = [0.012 * side, 0.47 * side];
    const [left, right] = [Math.min(near, far), Math.max(near, far)];
    parts.push(box("lid", [left, 0.86, -0.56], [right, 0.92, 0.57]));
    parts.push(box("lamp", [0.24 * side - 0.05, 0.5, -0.52], [0.24 * side + 0.05, 0.6, -0.44]));
    for (const end of [-1, 1]) {
      const [x, z] = [0.47 * side, 0.36 * end];
      parts.push(box("leg", [x - 0.1, 0.28, z - 0.13], [x + 0.1, 0.52, z + 0.13]));
      parts.push(box("chest", [x - 0.075, 0.106, z - 0.09], [x + 0.075, 0.3, z + 0.09]));
      // Wider at the bottom.
      parts.push(
        box("leg", [x - 0.09, 0, z - 0.14], [x + 0.09, 0.1, z + 0.11], [-0.02, -0.03, -0.03]),
      );
    }
  }
  const geometry = mergeGeometries(parts);
  const texels = NAMES.flatMap((name) => {
    const colour = COLOURS[name];
    return [colour >> 16, (colour >> 8) & 0xff, colour & 0xff, 0xff];
  });
  const map = new THREE.DataTexture(new Uint8Array(texels), NAMES.length, 1);
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return { geometry, map };
}
