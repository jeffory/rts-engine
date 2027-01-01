/** Which parts of the page there are cards for, and what they are about. */

import type { OrderName } from "../sight/orders.ts";

/** What clicks on a portrait do. */
export interface Clicks {
  click: string;
  /** Left out if it does nothing else with Shift. */
  shift?: string;
}

export type Subject =
  | {
      about: "unit";
      kind: number;
      /** The only one that is selected. Its name and health are beside it already. */
      alone: boolean;
      /** What it does, and how it is. */
      now?: string;
      /** What has to stand before it can be trained, in words. Empty if all of it does. */
      lacks?: string;
      clicks?: Clicks;
    }
  | { about: "wave"; kind: number; count: number }
  | {
      about: "order";
      order: OrderName;
      able: boolean;
      /** Only those are selected who open tunnels, and build nothing else. */
      tunnels: boolean;
    }
  | {
      about: "building";
      kind: string;
      /** The same for before it can be built. */
      lacks: string;
    };

const SUBJECTS = new WeakMap<Element, () => Subject>();
/** Parts that the mouse goes through, to the battlefield behind them. */
const SEEN_THROUGH = new Set<HTMLElement>();

/** Such a part has no tooltip of the browser, which would only be in the way. */
export function cardFor(
  element: HTMLElement,
  subject: () => Subject,
  solid: "solid" | "through" = "solid",
): void {
  SUBJECTS.set(element, subject);
  if (solid === "through") SEEN_THROUGH.add(element);
}

export const subjectOf = (element: Element): Subject | undefined => SUBJECTS.get(element)?.();

/** The part with a card that this one belongs to. */
export function partOf(element: Element | null): HTMLElement | undefined {
  for (let part = element; part; part = part.parentElement) {
    if (SUBJECTS.has(part)) return part as HTMLElement;
  }
  return undefined;
}

/** The same for a point of the page, if there is nothing but `surface` in the way. */
export function partAt(
  { x, y }: { x: number; y: number },
  surface: Element,
): HTMLElement | undefined {
  const top = document.elementFromPoint(x, y);
  if (!surface.contains(top)) return partOf(top);
  return [...SEEN_THROUGH].find((part) => {
    if (!part.checkVisibility()) return false;
    const { left, right, top, bottom } = (part.firstElementChild ?? part).getBoundingClientRect();
    return x >= left && x <= right && y >= top && y <= bottom;
  });
}
