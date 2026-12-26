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
 * further away than `wall` are hidden behind it. With `loose` they count from
 * that many times as far.
 */
export function bodyAt(
  bodies: readonly Body[],
  x: number,
  y: number,
  wall = Number.POSITIVE_INFINITY,
  loose = 1,
): Body | undefined {
  let best: Body | undefined;
  let bestShare = loose;
  for (const body of bodies) {
    if (body.distance > wall) continue;
    // Measured in body sizes, so a tank does not hide the soldier beside it.
    const share = Math.hypot(body.x - x, body.y - y) / Math.max(EASY_PX, body.radius);
    if (share < bestShare) [best, bestShare] = [body, share];
  }
  return best;
}

/** A hand that holds the mouse still moves it by no more than this. */
const REST_PX = 4;
/** How much further away soldiers may be than for a hit, where there are gaps between them. */
export const LOOSE = 2.5;

/**
 * The enemy that a click is about. While the mouse rests he stays the same as
 * long as he can, for soldiers walk, and there are gaps between them.
 */
export class EnemyPick {
  readonly #player: number;
  /** The last one who was hit, and from where. */
  #last: { unit: number; x: number; y: number } | undefined;

  constructor(player: number) {
    this.#player = player;
  }

  at(
    bodies: readonly Body[],
    { x, y }: { x: number; y: number },
    wall = Number.POSITIVE_INFINITY,
  ): number | undefined {
    const enemies = bodies.filter(({ owner }) => owner !== this.#player);
    const last = this.#last;
    if (last && Math.hypot(last.x - x, last.y - y) <= REST_PX) {
      const same = enemies.filter(({ unit }) => unit === last.unit);
      if (bodyAt(same, x, y, wall)) return last.unit;
      const other = bodyAt(enemies, x, y, wall)?.unit;
      if (other === undefined && bodyAt(same, x, y, wall, LOOSE)) return last.unit;
    }
    const unit = bodyAt(enemies, x, y, wall)?.unit;
    this.#last = unit === undefined ? undefined : { unit, x, y };
    return unit;
  }
}

/** Units with at least one member inside the box. */
export function unitsIn(bodies: readonly Body[], box: Box): number[] {
  const inside = bodies.filter(
    ({ x, y }) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
  );
  return [...new Set(inside.map((body) => body.unit))];
}
