/** Repeatable randomness for looks only. The simulation has its own. */

/** 0 to 1, fixed for each pair of whole numbers. */
export function hash(x: number, z: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** 0 to 1, smooth, one bump per unit. Repeats every `wrap` units if given. */
export function noise(x: number, z: number, wrap = 0): number {
  const [xi, zi] = [Math.floor(x), Math.floor(z)];
  const ease = (t: number) => t * t * (3 - 2 * t);
  const [u, v] = [ease(x - xi), ease(z - zi)];
  const around = (n: number) => (wrap ? ((n % wrap) + wrap) % wrap : n);
  const [x0, x1, z0, z1] = [around(xi), around(xi + 1), around(zi), around(zi + 1)];
  const north = hash(x0, z0) * (1 - u) + hash(x1, z0) * u;
  const south = hash(x0, z1) * (1 - u) + hash(x1, z1) * u;
  return north * (1 - v) + south * v;
}

/** Several sizes of `noise` on top of each other. */
export function layeredNoise(x: number, z: number, layers: number, wrap = 0): number {
  let [sum, weight, scale] = [0, 0.5, 1];
  for (let i = 0; i < layers; i++) {
    sum += weight * noise(x * scale + i * 17, z * scale + i * 31, wrap * scale);
    weight /= 2;
    scale *= 2;
  }
  return sum;
}
