/**
 * What the browser remembers from one visit to the next. Nothing in it is certain:
 * it may be older than the game, somebody may have changed it, and private windows
 * may refuse to remember anything. The game starts all the same.
 */

export type Shelf = Pick<Storage, "getItem" | "setItem">;

/** Even asking for it can be forbidden. */
export function shelf(): Shelf {
  try {
    if (globalThis.localStorage) return localStorage;
  } catch {
    // Then everything lasts as long as the page.
  }
  return { getItem: () => null, setItem: () => {} };
}

/** The entries under a name. There are none if it is anything else. */
export function recall(from: Shelf, name: string): Map<string, unknown> {
  try {
    const kept: unknown = JSON.parse(from.getItem(name) ?? "");
    if (typeof kept === "object" && kept) return new Map(Object.entries(kept));
  } catch {
    // Not there, not readable, or not allowed.
  }
  return new Map();
}

export function keep(on: Shelf, name: string, value: unknown): void {
  try {
    on.setItem(name, JSON.stringify(value));
  } catch {
    // It then lasts as long as the page.
  }
}
