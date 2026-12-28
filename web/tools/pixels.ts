/** The pixels that a triangle covers in a picture. */

import type { vec3 } from "@gltf-transform/core";

export type Spot2 = readonly [x: number, y: number];
/** The nearest place on the triangle, as shares of its corners, and how many pixels off it is. */
export type Near = (x: number, y: number) => { weights: vec3; off: number };

/** Those within `margin` of it count as well. Their middle is half a pixel further. */
export function eachPixel(
  corners: readonly Spot2[],
  [width, height]: Spot2,
  margin: number,
  visit: (x: number, y: number, near: Near) => void,
): void {
  const [a, b, c] = corners;
  if (!a || !b || !c) return;
  const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  if (Math.abs(area) < 1e-9) return;
  const near: Near = (x, y) => {
    const v = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area;
    const w = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
    if (v >= 0 && w >= 0 && v + w <= 1) return { weights: [1 - v - w, v, w], off: 0 };
    let best = { weights: [1, 0, 0] as vec3, off: Number.POSITIVE_INFINITY };
    const ends = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const [p, q] = [ends[k] ?? a, ends[(k + 1) % 3] ?? a];
      const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
      const along = ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1);
      const t = Math.min(1, Math.max(0, along));
      const off = Math.hypot(x - p[0] - dx * t, y - p[1] - dy * t);
      if (off >= best.off) continue;
      const weights: vec3 = [0, 0, 0];
      weights[k] = 1 - t;
      weights[(k + 1) % 3] = t;
      best = { weights, off };
    }
    return best;
  };
  const range = (axis: 0 | 1, most: number) => {
    const all = [a[axis], b[axis], c[axis]];
    return [
      Math.max(0, Math.floor(Math.min(...all) - margin)),
      Math.min(most - 1, Math.ceil(Math.max(...all) + margin)),
    ] as const;
  };
  const [[left, right], [top, bottom]] = [range(0, width), range(1, height)];
  for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) visit(x, y, near);
}
