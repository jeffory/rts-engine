/** Reads the answer to `work` in `crates/sim/src/query.rs`. */

import type { Progress } from "../sight/roster.ts";

/** Undefined if the unit neither digs nor builds. */
export function decodeWork(buffer: ArrayBuffer): Progress | undefined {
  const [percent, marks = 0] = new Int32Array(buffer);
  if (percent === undefined) return undefined;
  return { percent, mending: (marks & 1) > 0, another: (marks & 2) > 0 };
}
