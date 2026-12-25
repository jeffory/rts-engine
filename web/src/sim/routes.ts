/** Reads what `write_routes` in `crates/sim/src/snapshot.rs` writes. */

export interface Route {
  unit: number;
  /** x and z in metres, from where the unit is to its last queued order. */
  points: [number, number][];
  /** The places its members are making for. */
  places: [number, number][];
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
    const [unit = 0, points = 0, places = 0] = words.subarray(at, at + 3);
    at += 3;
    routes.push({ unit, points: pairs(points), places: pairs(places) });
  }
  return routes;
}
