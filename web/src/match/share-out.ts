/** Which of several buildings of a kind trains whoever is asked for next. */

export interface Waiting {
  id: number;
  /** How many are in its queue, and how long all of them take. */
  count: number;
  seconds: number;
  /** Goes up with every order. Whoever has the lowest number had none for the longest time. */
  used: number;
}

/**
 * Where `more` of them, who take so many `seconds` each, are ready soonest. They
 * are fewer if no queue has room for them, as only `most` can wait in one.
 */
export function shareOut(
  all: readonly Waiting[],
  more: number,
  seconds: number,
  most: number,
): number[] {
  const places = all.map((place) => ({ ...place }));
  const chosen: number[] = [];
  while (chosen.length < more) {
    const [next] = places
      .filter(({ count }) => count < most)
      .sort((a, b) => a.seconds - b.seconds || a.used - b.used);
    if (!next) break;
    next.count++;
    next.seconds += seconds;
    chosen.push(next.id);
  }
  return chosen;
}
