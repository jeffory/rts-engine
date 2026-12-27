/** Reads the answer to `work` in `crates/sim/src/query.rs`. */

import type { Progress } from "../sight/roster.ts";
import { waitsFor } from "../words.ts";
import type { BattleInfo } from "./module.ts";
import { obstacleIn } from "./obstacle.ts";

/** Undefined if the unit neither digs nor builds nor repairs. */
export function decodeWork(
  buffer: ArrayBuffer,
  { unit_kinds, structures }: Pick<BattleInfo, "unit_kinds" | "structures">,
): Progress | undefined {
  const [percent, marks = 0, inTheWay = 0, built = -1] = new Int32Array(buffer);
  if (percent === undefined) return undefined;
  const obstacle = obstacleIn(inTheWay);
  const waits = obstacle && waitsFor(obstacle, unit_kinds);
  const builds = ((marks & 4) > 0 ? unit_kinds : structures)[built]?.name;
  return { percent, mending: (marks & 1) > 0, another: (marks & 2) > 0, waits, builds };
}
