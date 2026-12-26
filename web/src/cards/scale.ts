/** How far a unit shoots and sees, as marks on a line. */

import { icon } from "../icons.ts";
import { make } from "../sight/dom.ts";
import type { Facts } from "./knowledge.ts";

/** It is drawn at least this far, or nobody could tell how short a reach is. */
const LEAST_M = 40;
/** What a label takes, in metres on the scale. */
const LABEL_M = 9;

/**
 * Moves labels apart that would cover each other, as little as possible. `at` is
 * where each of them belongs. The order stays, also of those at the same place.
 */
export function spread(at: readonly number[], gap: number): number[] {
  const order = at.map((_, i) => i).sort((a, b) => (at[a] ?? 0) - (at[b] ?? 0));
  // Without the gaps that lie before them, those that touch are all at one place.
  const touching: { sum: number; count: number }[] = [];
  const middle = ({ sum, count }: { sum: number; count: number }) => sum / count;
  order.forEach((i, rank) => {
    let last = { sum: (at[i] ?? 0) - rank * gap, count: 1 };
    for (let before = touching.at(-1); before; before = touching.at(-1)) {
      if (middle(before) <= middle(last)) break;
      touching.pop();
      last = { sum: before.sum + last.sum, count: before.count + last.count };
    }
    touching.push(last);
  });
  const places = touching.flatMap((some) =>
    Array.from({ length: some.count }, () => Math.max(0, middle(some))),
  );
  const moved: number[] = [];
  order.forEach((i, rank) => {
    moved[i] = (places[rank] ?? 0) + rank * gap;
  });
  return moved;
}

/** A line with a mark every ten metres, beside it a bar for each weapon. */
export function scaleOf({ reaches, sees }: Pick<Facts, "reaches" | "sees">): HTMLElement {
  const scale = make("div", "metres");
  const far = Math.max(LEAST_M, sees, ...reaches.map(({ to }) => to));
  scale.style.setProperty("--far", String(far));
  const labels: { at: number; parts: (Node | string)[]; className: string }[] = [];
  reaches.forEach(({ from, to, words }, i) => {
    const bar = make("i", "reach");
    bar.style.setProperty("--from", String(from));
    bar.style.setProperty("--to", String(to));
    bar.style.setProperty("--n", String(i));
    scale.append(bar);
    labels.push({ at: to, parts: [make("b", "", `${to} m`), ` ${words}`], className: "" });
    if (from > 0) {
      labels.push({ at: from, parts: [make("b", "", `${from} m`), " at least"], className: "" });
    }
  });
  const eye = make("i", "sees");
  eye.style.setProperty("--to", String(sees));
  scale.append(eye);
  labels.push({
    at: sees,
    parts: [icon("eye"), make("b", "", `${sees} m`), "sight"],
    className: "sight",
  });
  const places = spread(
    labels.map(({ at }) => at),
    LABEL_M,
  );
  labels.forEach(({ parts, className }, i) => {
    const label = make("p", className, ...parts);
    label.style.setProperty("--at", String(places[i]));
    scale.append(label);
  });
  return scale;
}
