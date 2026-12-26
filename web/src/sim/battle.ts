/** Reads what `write_battle` in `crates/sim/src/query.rs` writes. */

export interface BattleStatus {
  outcome: "won" | "lost" | undefined;
  /** How much of the time it needs at the post the enemy has had, in percent. */
  overrun: number;
  /** Whether the enemy is there now, and if so, whether any of us are as well. */
  post: "ours" | "contested" | "taken";
  /** All waves of the enemy, and how many have not arrived yet. */
  waves: number;
  coming: number;
  /** Seconds until each of those, and what the first brings. */
  until: number[];
  units: { kind: number; count: number }[];
}

/** Undefined if the battle cannot be won or lost. */
export function decodeBattle(buffer: ArrayBuffer): BattleStatus | undefined {
  const words = new Int32Array(buffer);
  if (words.length === 0) return undefined;
  const [outcome = 0, overrun = 0, post = 0, waves = 0, coming = 0, ...rest] = words;
  const units = rest.slice(coming);
  return {
    outcome: ([undefined, "won", "lost"] as const)[outcome],
    overrun,
    post: (["ours", "contested", "taken"] as const)[post] ?? "ours",
    waves,
    coming,
    until: rest.slice(0, coming).map((ticks) => Math.ceil(ticks / 20)),
    units: Array.from({ length: units.length / 2 }, (_, i) => ({
      kind: units[2 * i] ?? 0,
      count: units[2 * i + 1] ?? 0,
    })),
  };
}
