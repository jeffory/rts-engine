/** Reads what `write_routes` in `crates/sim/src/query.rs` writes. */

export interface Route {
  unit: number;
  /**
   * x and z in metres, from where the unit is to where its last queued order
   * takes it. An attack ends where it opens fire. Empty if it stays.
   */
  points: [number, number][];
  /** The places its members are making for, if they will get there. */
  places: [number, number][];
  /** Whom it was told to attack, the next one first. */
  targets: Target[];
  /** The points between which it goes back and forth until it is told to stop. */
  stops: [number, number][];
  /** The unit that it guards. */
  ward: number | undefined;
}

export interface Target {
  unit: number;
  /**
   * The point from which it opens fire at them. Undefined if it goes right up
   * to them, or fires from where it is now.
   */
  from: [number, number] | undefined;
}

export function decodeRoutes(buffer: ArrayBuffer): Route[] {
  const words = new Int32Array(buffer);
  const routes: Route[] = [];
  let at = 0;
  const pairs = (count: number) =>
    Array.from({ length: count }, (): [number, number] => {
      at += 2;
      return [(words[at - 2] ?? 0) / 100, (words[at - 1] ?? 0) / 100];
    });
  while (at < words.length) {
    const [unit = 0, points = 0, places = 0, targets = 0, stops = 0, ward = -1] = words.subarray(
      at,
      at + 6,
    );
    at += 6;
    const route: Route = {
      unit,
      points: pairs(points),
      places: pairs(places),
      stops: pairs(stops),
      targets: [],
      ward: ward < 0 ? undefined : ward,
    };
    for (const end = at + 2 * targets; at < end; at += 2) {
      const [unit = 0, from = -1] = words.subarray(at, at + 2);
      route.targets.push({ unit, from: route.points[from] });
    }
    routes.push(route);
  }
  return routes;
}
