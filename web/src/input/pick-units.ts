/** Finding units by where they are on the screen. */

/** One soldier or vehicle as the player sees it, in pixels. */
export interface Body {
  unit: number;
  kind: number;
  owner: number;
  x: number;
  y: number;
  radius: number;
  /** From the camera, in metres. */
  distance: number;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Small things are easier to hit than they look. */
const EASY_PX = 12;

export function boxBetween(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return {
    left: Math.min(a.x, b.x),
    top: Math.min(a.y, b.y),
    right: Math.max(a.x, b.x),
    bottom: Math.max(a.y, b.y),
  };
}

/**
 * The body under a point, or the nearest one that is close enough. Those
 * further away than `wall` are hidden behind it.
 */
export function bodyAt(
  bodies: readonly Body[],
  x: number,
  y: number,
  wall = Number.POSITIVE_INFINITY,
): Body | undefined {
  let best: Body | undefined;
  let bestShare = 1;
  for (const body of bodies) {
    if (body.distance > wall) continue;
    // Measured in body sizes, so a tank does not hide the soldier beside it.
    const share = Math.hypot(body.x - x, body.y - y) / Math.max(EASY_PX, body.radius);
    if (share < bestShare) [best, bestShare] = [body, share];
  }
  return best;
}

/** Units with at least one member inside the box. */
export function unitsIn(bodies: readonly Body[], box: Box): number[] {
  const inside = bodies.filter(
    ({ x, y }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
  );
  return [...new Set(inside.map((body) => body.unit))];
}
