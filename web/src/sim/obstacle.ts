/** Reads what `pack_obstacle` in `crates/sim/src/query.rs` packs. */

/** Whom or what keeps people from working somewhere. */
export interface Obstacle {
  /** `leaves` is going to. `stuck` is one of ours who has nowhere to go. */
  why: "leaves" | "stuck" | "enemy" | "wreck";
  /** Index into `BattleInfo.unit_kinds`, or -1 for a wreck. */
  kind: number;
}

const REASONS = ["leaves", "stuck", "enemy", "wreck"] as const;

export function obstacleIn(word: number): Obstacle | undefined {
  const why = REASONS[(word & 7) - 1];
  return why && { why, kind: (word >> 3) - 1 };
}

/** Whether waiting is of no use. */
export const stays = (obstacle: Obstacle | undefined): boolean =>
  obstacle !== undefined && obstacle.why !== "leaves";
