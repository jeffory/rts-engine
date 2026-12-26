/** Reads the answer to `work` in `crates/sim/src/query.rs`. */

import type { Progress } from "../sight/roster.ts";

/** Undefined if the unit neither digs nor builds. */
export function decodeWork(buffer: ArrayBuffer): Progress | undefined {
  const [percent, mending] = new Int32Array(buffer);
  return percent === undefined ? undefined : { percent, mending: mending === 1 };
}
