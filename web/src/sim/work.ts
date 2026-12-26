/** Reads the answer to `work` in `crates/sim/src/query.rs`. */

import type { Progress } from "../sight/roster.ts";
import { waitsFor } from "../words.ts";
import type { UnitKind } from "./module.ts";
import { obstacleIn } from "./obstacle.ts";

/** Undefined if the unit neither digs nor builds. */
export function decodeWork(
  buffer: ArrayBuffer,
  kinds: readonly Pick<UnitKind, "name">[],
): Progress | undefined {
  const [percent, marks = 0, inTheWay = 0] = new Int32Array(buffer);
  if (percent === undefined) return undefined;
  const obstacle = obstacleIn(inTheWay);
  const waits = obstacle && waitsFor(obstacle, kinds);
  return { percent, mending: (marks & 1) > 0, another: (marks & 2) > 0, waits };
}
