/**
 * Planning a trench: click where it starts, then on every corner, look at what
 * the simulation makes of it, and confirm. The page never decides by itself
 * where digging is possible.
 */

import type { Section } from "../sim/trenches.ts";
import { Chain, type Point } from "./chain.ts";
import { DRAG_PX } from "./right-button.ts";

/** Corners this close to another trench are joined to it. */
const SNAP_M = 2.5;
/** If the preview ends further than this from the line, it was cut short. */
const CUT_M = 1.5;
/** The mouse has to move this far before the simulation is asked again. */
const MOVED_M = 0.05;

interface Spot {
  x: number;
  y: number;
}

export interface TrenchTarget {
  groundAt(x: number, y: number): { x: number; z: number } | undefined;
  /** The nearest trench, finished or planned, if one is that close. */
  trenchNear(x: number, z: number, reach: number): Point | undefined;
  /** Where a point on the ground is on the page. */
  onPage(x: number, z: number): Spot | undefined;
  preview(line: Point[]): Promise<Section[]>;
  dig(line: Point[], queue: boolean): void;
  /** Called whenever the preview changed. */
  changed(): void;
}

/** What is drawn on the ground. */
export interface TrenchPreview {
  /** What confirming would dig. */
  sure: readonly Section[];
  /** What the next click would add to that. */
  next: readonly Section[];
  /** The corners so far, or where the first one would be. */
  corners: readonly Point[];
}

export class TrenchTool {
  readonly #target: TrenchTarget;
  readonly #view: HTMLElement;
  readonly #bubble = document.createElement("div");
  readonly #text = document.createElement("span");
  readonly #hint = document.createElement("small");
  readonly #confirm = document.createElement("button");
  readonly #cancel = document.createElement("button");
  #active = false;
  /** Where the mouse is on the page, if it is over the battlefield. */
  #pointer: Spot | undefined;
  /** Where the left button went down, and whether that began the line. */
  #pressed: (Spot & { began: boolean }) | undefined;
  /** The point on the ground that the line goes to at the moment. */
  #aim: Point | undefined;
  #chain = new Chain();
  #sure: Section[] = [];
  #next: Section[] = [];
  /** The line that is being looked at, and whether a newer one is waiting. */
  #asking = false;
  #stale = false;

  constructor(view: HTMLElement, target: TrenchTarget) {
    this.#target = target;
    this.#view = view;
    this.#bubble.id = "trench";
    this.#bubble.hidden = true;
    this.#confirm.type = "button";
    this.#confirm.textContent = "Dig (Enter)";
    this.#confirm.addEventListener("click", (event) => this.confirm(event.shiftKey));
    this.#cancel.type = "button";
    this.#cancel.addEventListener("click", () => this.back());
    this.#bubble.append(this.#text, this.#hint, this.#confirm, this.#cancel);
    document.body.append(this.#bubble);

    // While in use, the tool has the left button to itself.
    const press = (event: PointerEvent) => {
      if (!this.#active || event.button !== 0) return;
      event.stopImmediatePropagation();
      view.setPointerCapture(event.pointerId);
      const began = this.#chain.placed.length === 0;
      this.#pressed = { x: event.clientX, y: event.clientY, began };
      if (began) this.#place(event);
    };
    view.addEventListener("pointerdown", press, { capture: true });
    view.addEventListener("pointermove", (event) => {
      this.#pointer = { x: event.clientX, y: event.clientY };
    });
    view.addEventListener("pointerleave", () => {
      this.#pointer = undefined;
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button !== 0 || !this.#pressed) return;
      const { x, y, began } = this.#pressed;
      this.#pressed = undefined;
      // Whoever drags from the start instead of clicking gets a piece as well.
      const dragged = Math.hypot(event.clientX - x, event.clientY - y) > DRAG_PX;
      if (dragged || !began) this.#place(event);
    });
    view.addEventListener("pointercancel", () => {
      this.#pressed = undefined;
    });
  }

  get active(): boolean {
    return this.#active;
  }

  get preview(): TrenchPreview {
    const { placed } = this.#chain;
    const corners = placed.length === 0 && this.#aim ? [this.#aim] : placed;
    return { sure: this.#sure, next: this.#next, corners };
  }

  start(): void {
    this.#active = true;
    this.#view.classList.add("planning");
    this.#clear();
  }

  stop(): void {
    this.#active = false;
    this.#view.classList.remove("planning");
    this.#clear();
  }

  confirm(queue: boolean): void {
    if (!this.#sure.some(({ state }) => state === "open")) return;
    this.#target.dig(this.#chain.sure, queue);
    this.stop();
  }

  /** Takes the last piece back. With only one, the tool is put away. */
  back(): void {
    if (this.#chain.back()) void this.#look();
    else this.stop();
  }

  /** Call once per drawn frame. The ground moves below a mouse that rests. */
  frame(): void {
    if (this.#active) this.#follow();
    const at = this.#active ? this.#anchor() : undefined;
    this.#bubble.hidden = !at;
    if (!at) return;
    const { offsetWidth: width, offsetHeight: height } = this.#bubble;
    this.#bubble.style.left = `${Math.min(innerWidth - width - 12, Math.max(12, at.x + 18))}px`;
    this.#bubble.style.top = `${Math.min(innerHeight - height - 12, Math.max(12, at.y + 18))}px`;
  }

  /** The buttons stay at the last corner, where the mouse can get to them. */
  #anchor(): Spot | undefined {
    const last = this.#chain.pieces > 0 ? this.#chain.placed.at(-1) : undefined;
    return last ? this.#target.onPage(last[0], last[1]) : this.#pointer;
  }

  #clear(): void {
    this.#pressed = this.#aim = undefined;
    this.#chain = new Chain();
    this.#sure = [];
    this.#next = [];
    this.#describe();
    this.#target.changed();
  }

  #pointAt({ x, y }: Spot): Point | undefined {
    const at = this.#target.groundAt(x, y);
    return at && (this.#target.trenchNear(at.x, at.z, SNAP_M) ?? [at.x, at.z]);
  }

  #place(event: PointerEvent): void {
    const at = this.#pointAt({ x: event.clientX, y: event.clientY });
    if (!at) return;
    this.#chain.place(at);
    void this.#look();
  }

  /** The end of the line goes to where the mouse is now. */
  #follow(): void {
    const [to, was] = [this.#pointer && this.#pointAt(this.#pointer), this.#aim];
    if (to && was ? Math.hypot(to[0] - was[0], to[1] - was[1]) < MOVED_M : to === was) return;
    this.#aim = to;
    this.#chain.move(to);
    void this.#look();
  }

  /** Asks about the newest line. Lines in between are skipped. */
  async #look(): Promise<void> {
    this.#stale = true;
    if (this.#asking) return;
    this.#asking = true;
    while (this.#stale) {
      this.#stale = false;
      const chain = this.#chain;
      const [sure, line] = [chain.sure, chain.line];
      const ask = async (line: Point[]) => (line.length > 1 ? this.#target.preview(line) : []);
      const longer = line.length > sure.length;
      const [now, all] = await Promise.all([ask(sure), longer ? ask(line) : []]);
      // Cancelled, or begun afresh, while the question was on its way.
      if (this.#chain !== chain) continue;
      this.#sure = now;
      // Both begin alike, with about one section for every metre.
      this.#next = all.slice(now.length);
      this.#describe(isCut(sure, now), longer && isCut(line, all));
      this.#target.changed();
    }
    this.#asking = false;
  }

  /** `full` if the line is longer than a trench can be, `fills` if the next click makes it so. */
  #describe(full = false, fills = false): void {
    const { placed, pieces } = this.#chain;
    const following = pieces === 0;
    this.#bubble.classList.toggle("following", following);
    if (following && this.#sure.length === 0) {
      this.#text.textContent =
        placed.length === 0 ? "Click where the trench starts" : "Click where it ends or turns";
      this.#hint.hidden = this.#confirm.hidden = true;
      return;
    }
    const [open, blocked] = [count(this.#sure, "open"), count(this.#sure, "blocked")];
    const parts = [open > 0 ? `${open} m to dig` : "Nothing to dig here"];
    if (blocked > 0) parts.push(`${blocked} m blocked`);
    if (full) parts.push("as long as one can be");
    this.#text.textContent = parts.join(", ");
    this.#hint.hidden = full;
    this.#hint.textContent = following ? "Click where it ends or turns" : this.#offer(fills);
    this.#confirm.hidden = open === 0;
    this.#cancel.textContent = pieces > 1 ? "Take back (Esc)" : "Cancel (Esc)";
  }

  /** What the next click would do. */
  #offer(fills: boolean): string {
    if (this.#next.length === 0) return "Click to add more";
    const more = count(this.#next, "open");
    if (more === 0) return "Nothing more to dig there";
    return `Click to add ${fills ? "the last " : ""}${more} m`;
  }
}

function count(sections: readonly Section[], state: Section["state"]): number {
  return sections.filter((section) => section.state === state).length;
}

/** Whether the simulation made less of a line than was asked for. */
function isCut(line: readonly Point[], sections: readonly Section[]): boolean {
  const [end, last] = [line.at(-1), sections.at(-1)];
  return Boolean(end && last && Math.hypot(end[0] - last.x, end[1] - last.z) > CUT_M);
}
