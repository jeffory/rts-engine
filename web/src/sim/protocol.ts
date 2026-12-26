/** Messages between the page and the simulation worker. */

import type { Action, BattleInfo, Query, Report } from "./module.ts";

/** Requests that get a reply. */
export interface Calls {
  /** `battle` is a number that the page gives it, and `player` whose it is. */
  load: {
    args: { data: string; scenario: string; seed?: bigint; player: number; battle: number };
    result: BattleInfo;
  };
  command: { args: { player: number; action: Action }; result: undefined };
  pace: { args: { paused: boolean; speed: number }; result: undefined };
  step: { args: { ticks: number }; result: number };
  query: { args: Query; result: ArrayBuffer };
  report: { args: undefined; result: Report };
  replay: { args: undefined; result: string };
  hash: { args: undefined; result: string };
}

export type CallName = keyof Calls;

export type Request = {
  [K in CallName]: { type: K; id: number; args: Calls[K]["args"] };
}[CallName];

export type ToWorker =
  | Request
  | { type: "recycle"; buffers: ArrayBuffer[] }
  /** Leads to the ground worker. */
  | { type: "ground"; port: MessagePort };

interface Look {
  battle: number;
  /** Counts them. */
  look: number;
  /** `SimModule.eyes`. */
  eyes: ArrayBuffer;
  /** `SimModule.terrain`, if any has changed. */
  terrain: ArrayBuffer | undefined;
}

/** From the simulation to the ground worker. */
export type ToGround = (Look & { type: "begin"; map: ArrayBuffer }) | (Look & { type: "look" });

/** From the ground worker to the page. */
export interface GroundNews {
  battle: number;
  /** The last look that it is the answer to. */
  look: number;
  /** Without fog everything is seen. */
  foggy: boolean;
  /** `GroundModule.picture`. Its buffer may be longer, from a battle on a larger map. */
  picture: Uint8Array<ArrayBuffer>;
  /** What has changed of the ground as the player knows it. */
  terrain: ArrayBuffer | undefined;
  /** How long it took. */
  ms: number;
}

export type FromWorker =
  | { type: "reply"; id: number; value: unknown }
  | { type: "failed"; id: number; message: string }
  | { type: "crashed"; message: string }
  /**
   * `battle` is the number it was loaded with, `tickMs` how long the newest tick
   * took to simulate, and `looks` the last look that the ground worker was asked for.
   */
  | { type: "snapshot"; battle: number; buffer: ArrayBuffer; tickMs: number; looks: number };
