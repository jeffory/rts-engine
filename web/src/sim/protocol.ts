/** Messages between the page and the simulation worker. */

import type { Action, BattleInfo, Report } from "./module.ts";

/** Requests that get a reply. */
export interface Calls {
  load: { args: { data: string; scenario: string; seed?: bigint }; result: BattleInfo };
  command: { args: { player: number; action: Action }; result: undefined };
  pace: { args: { paused: boolean; speed: number }; result: undefined };
  step: { args: { ticks: number }; result: number };
  /** Where these units are going, for `decodeRoutes`. */
  routes: { args: { units: number[] }; result: ArrayBuffer };
  report: { args: undefined; result: Report };
  replay: { args: undefined; result: string };
  hash: { args: undefined; result: string };
}

export type CallName = keyof Calls;

export type Request = {
  [K in CallName]: { type: K; id: number; args: Calls[K]["args"] };
}[CallName];

export type ToWorker = Request | { type: "recycle"; buffers: ArrayBuffer[] };

export type FromWorker =
  | { type: "reply"; id: number; value: unknown }
  | { type: "failed"; id: number; message: string }
  | { type: "crashed"; message: string }
  /** Terrain that changed. Sent before the snapshot of the same tick. */
  | { type: "terrain"; buffer: ArrayBuffer }
  /** `tickMs` is how long the newest tick took to simulate. */
  | { type: "snapshot"; buffer: ArrayBuffer; tickMs: number };
