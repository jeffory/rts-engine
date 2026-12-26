/** Where the dashes of a line on the ground lie. */

type Point = readonly [x: number, z: number];

export interface Dash {
  x: number;
  z: number;
  /** In radians, clockwise from north. */
  heading: number;
}

/** At even distances, measured back from the end so they stay put. */
export function dashesAlong(points: readonly Point[], gap: number): Dash[] {
  const dashes: Dash[] = [];
  let next = gap;
  for (let i = points.length - 1; i > 0; i--) {
    const [[toX, toZ], [x, z]] = [points[i] ?? [0, 0], points[i - 1] ?? [0, 0]];
    const [dx, dz] = [toX - x, toZ - z];
    const length = Math.hypot(dx, dz);
    const heading = Math.atan2(dx, -dz);
    for (; next < length; next += gap) {
      const back = next / length;
      dashes.push({ x: toX - dx * back, z: toZ - dz * back, heading });
    }
    next -= length;
  }
  return dashes;
}

/** Those that are further than `far` from another line. */
export function awayFrom(dashes: readonly Dash[], line: readonly Point[], far: number): Dash[] {
  const isNear = ({ x, z }: Dash) =>
    line.some(([toX, toZ], i) => {
      const [fromX, fromZ] = line[i - 1] ?? [toX, toZ];
      const [dx, dz] = [toX - fromX, toZ - fromZ];
      const along = ((x - fromX) * dx + (z - fromZ) * dz) / (dx * dx + dz * dz || 1);
      const share = Math.min(1, Math.max(0, along));
      return Math.hypot(fromX + dx * share - x, fromZ + dz * share - z) <= far;
    });
  return dashes.filter((dash) => !isNear(dash));
}
