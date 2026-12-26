/**
 * Marks where enemies were before they went out of sight: what they are, and in
 * a ring that runs out how long ago that was.
 */

import { TICKS_PER_SECOND } from "../sim/interpolator.ts";
import type { UnitKind } from "../sim/module.ts";
import type { Mark } from "../sim/snapshot.ts";
import { make, write } from "./dom.ts";
import { mark as silhouette } from "./pictures.ts";

/** The same as `MEMORY_TICKS` in `crates/sim/src/world/watch.rs`. */
export const REMEMBERED_SECONDS = 30;
/** Pieces of the ring. */
const PIECES = 12;
/** The mark stands this far above the ground, in metres. */
const UP_M = 1;

interface Shown {
  element: HTMLElement;
  pieces: readonly SVGPathElement[];
  label: HTMLElement;
}

/** How much is left of a mark, from 1 down to 0. */
export function leftOf(mark: Mark, tick: number): number {
  const seconds = (tick - mark.tick) / TICKS_PER_SECOND;
  return Math.min(1, Math.max(0, 1 - seconds / REMEMBERED_SECONDS));
}

export class LastSeen {
  readonly element = make("div");
  readonly #shown = new Map<number, Shown>();

  constructor() {
    this.element.id = "last-seen";
  }

  /** Call once per drawn frame. `onPage` says where a place is on the page. */
  update(
    marks: readonly Mark[],
    tick: number,
    kinds: readonly UnitKind[],
    onPage: (x: number, z: number, up: number) => { x: number; y: number } | undefined,
  ): void {
    for (const [unit, { element }] of this.#shown) {
      if (marks.some((mark) => mark.unit === unit)) continue;
      element.remove();
      this.#shown.delete(unit);
    }
    for (const mark of marks) {
      const { element, pieces, label } = this.#shown.get(mark.unit) ?? this.#add(mark, kinds);
      const at = onPage(mark.x, mark.z, UP_M);
      element.hidden = !at;
      if (!at) continue;
      const left = leftOf(mark, tick);
      element.style.transform = `translate(${at.x}px, ${at.y}px)`;
      element.style.opacity = String(Math.min(1, 0.45 + 0.6 * left));
      pieces.forEach((piece, i) => {
        piece.classList.toggle("over", i >= left * PIECES);
      });
      write(label, `${Math.floor((tick - mark.tick) / TICKS_PER_SECOND)} s`);
    }
  }

  #add({ unit, kind }: Mark, kinds: readonly UnitKind[]): Shown {
    const element = make("div", "last");
    element.innerHTML = RING;
    const pieces = [...element.querySelectorAll("path")];
    const label = make("span");
    element.append(silhouette(kinds[kind]?.name ?? ""), label);
    this.element.append(element);
    const shown = { element, pieces, label };
    this.#shown.set(unit, shown);
    return shown;
  }
}

const RING = `<svg class="ring" viewBox="0 0 46 46" fill="none" stroke="currentColor" stroke-width="2.4">${Array.from(
  { length: PIECES },
  (_, i) => {
    const turn = (360 / PIECES) * i + 3;
    return `<path d="M23 2.5 A20.5 20.5 0 0 1 31.4 4.3" transform="rotate(${turn} 23 23)"/>`;
  },
).join("")}</svg>`;
