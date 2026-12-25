/**
 * Planning a trench: drag a line, look at what the simulation makes of it,
 * then confirm. The page never decides by itself where digging is possible.
 */

import type { Section } from "../sim/trenches.ts";

export type Point = [x: number, z: number];

/** Ends this close to an existing trench are joined to it. */
const SNAP_M = 2.5;

export interface TrenchTarget {
  groundAt(x: number, y: number): { x: number; z: number } | undefined;
  /** The nearest finished trench, if one is that close. */
  trenchNear(x: number, z: number, reach: number): Point | undefined;
  /** Where a point on the ground is on the page. */
  onPage(x: number, z: number): { x: number; y: number } | undefined;
  preview(line: Point[]): Promise<Section[]>;
  dig(line: Point[], queue: boolean): void;
  /** Called whenever the preview changed. */
  changed(): void;
}

export class TrenchTool {
  readonly #target: TrenchTarget;
  readonly #view: HTMLElement;
  readonly #bubble = document.createElement("div");
  readonly #text = document.createElement("span");
  readonly #confirm = document.createElement("button");
  #active = false;
  #dragging = false;
  #line: Point[] = [];
  #sections: Section[] = [];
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
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel (Esc)";
    cancel.addEventListener("click", () => this.stop());
    this.#bubble.append(this.#text, this.#confirm, cancel);
    document.body.append(this.#bubble);

    // While in use, the tool has both buttons to itself: a click that puts it
    // away must not be taken for an order as well.
    const press = (event: PointerEvent) => {
      if (!this.#active || (event.button !== 0 && event.button !== 2)) return;
      event.stopImmediatePropagation();
      if (event.button === 2) return this.stop();
      const start = this.#pointAt(event);
      if (!start) return;
      view.setPointerCapture(event.pointerId);
      this.#dragging = true;
      this.#line = [start];
      this.#look();
    };
    view.addEventListener("pointerdown", press, { capture: true });
    view.addEventListener("pointermove", (event) => {
      if (!this.#dragging) return;
      const end = this.#pointAt(event);
      if (end && this.#line[0]) this.#line = [this.#line[0], end];
      this.#look();
    });
    for (const type of ["pointerup", "pointercancel"]) {
      view.addEventListener(type, () => {
        this.#dragging = false;
      });
    }
  }

  get active(): boolean {
    return this.#active;
  }

  /** What would be dug. */
  get sections(): readonly Section[] {
    return this.#sections;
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
    if (!this.#sections.some(({ state }) => state === "open")) return;
    this.#target.dig(this.#line, queue);
    this.stop();
  }

  /** Call once per drawn frame. Keeps the buttons at the end of the line. */
  frame(): void {
    const last = this.#sections.at(-1);
    const at = last && this.#target.onPage(last.x, last.z);
    this.#bubble.hidden = !at;
    if (!at) return;
    const { offsetWidth: width, offsetHeight: height } = this.#bubble;
    this.#bubble.style.left = `${Math.min(innerWidth - width - 12, Math.max(12, at.x + 18))}px`;
    this.#bubble.style.top = `${Math.min(innerHeight - height - 12, Math.max(12, at.y + 18))}px`;
    this.#bubble.classList.toggle("dragging", this.#dragging);
  }

  #clear(): void {
    this.#dragging = false;
    this.#line = [];
    this.#sections = [];
    this.#target.changed();
  }

  #pointAt(event: PointerEvent): Point | undefined {
    const at = this.#target.groundAt(event.clientX, event.clientY);
    return at && (this.#target.trenchNear(at.x, at.z, SNAP_M) ?? [at.x, at.z]);
  }

  /** Asks about the newest line. Lines in between are skipped. */
  async #look(): Promise<void> {
    this.#stale = true;
    if (this.#asking) return;
    this.#asking = true;
    while (this.#stale && this.#line.length > 0) {
      this.#stale = false;
      const line = this.#line;
      const sections = await this.#target.preview(line);
      // Cancelled, or begun afresh, while the question was on its way.
      if (this.#line.length === 0 || this.#line[0] !== line[0]) continue;
      this.#sections = sections;
      this.#describe();
      this.#target.changed();
    }
    this.#asking = false;
  }

  #describe(): void {
    const count = (state: Section["state"]) =>
      this.#sections.filter((section) => section.state === state).length;
    const [open, blocked] = [count("open"), count("blocked")];
    const parts = [open > 0 ? `${open} m to dig` : "Nothing to dig here"];
    if (blocked > 0) parts.push(`${blocked} m blocked`);
    this.#text.textContent = parts.join(", ");
    this.#confirm.hidden = open === 0;
  }
}
