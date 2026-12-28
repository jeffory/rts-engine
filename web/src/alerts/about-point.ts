/** What is said when a point of a match changes hands, or is about to. */

import { amount, areOrIs, within } from "../words.ts";
import type { Alert } from "./log.ts";

/** Undefined for everything else. */
export function aboutPoint({
  kind,
  place = "",
  income = 0,
}: Pick<Alert, "kind"> & Partial<Pick<Alert, "place" | "income">>):
  | { words: string; more: string }
  | undefined {
  switch (kind) {
    case "point-ours":
      return { words: `${place} ${areOrIs(place)} ours`, more: `+${amount(income)} a minute` };
    case "point-losing":
      return { words: `Losing ${within(place)}`, more: "Send somebody" };
    case "point-lost":
      return { words: `${place} ${areOrIs(place)} lost`, more: `−${amount(income)} a minute` };
    default:
      return undefined;
  }
}
