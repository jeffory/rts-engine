/** Reads what `write_battle` in `crates/sim/src/query.rs` writes. */

export interface BattleStatus {
  outcome: "won" | "lost" | undefined;
  /** How much of the time it needs at the post the enemy has had, in percent. */
  overrun: number;
  /** All waves of the enemy, and how many have not arrived yet. */
  waves: number;
  coming: number;
  /** Seconds until the next one, and what it brings. */
  seconds: number;
  units: { kind: number; count: number }[];
}

/** Undefined if the battle cannot be won or lost. */
export function decodeBattle(buffer: ArrayBuffer): BattleStatus | undefined {
  const words = new Int32Array(buffer);
  if (words.length === 0) return undefined;
  const [outcome = 0, overrun = 0, waves = 0, coming = 0, ticks = 0, ...rest] = words;
  return {
    outcome: ([undefined, "won", "lost"] as const)[outcome],
    overrun,
    waves,
    coming,
    seconds: Math.ceil(ticks / 20),
    units: Array.from({ length: rest.length / 2 }, (_, i) => ({
      kind: rest[2 * i] ?? 0,
      count: rest[2 * i + 1] ?? 0,
    })),
  };
}
