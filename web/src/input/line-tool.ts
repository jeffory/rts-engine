/**
 * Planning a trench, or whatever else follows a line: click where it starts,
 * then on every corner, look at what the simulation makes of it, and confirm.
 * The page never decides by itself where that is possible.
 */

import { type Laid, type LineWork, TRENCH } from "../line-works.ts";
import { make, makeButton, show, write } from "../sight/dom.ts";
import { hint } from "../sight/key-hint.ts";
import type { UnitKind } from "../sim/module.ts";
import { stays } from "../sim/obstacle.ts";
import type { Section } from "../sim/trenches.ts";
import { inTheWay } from "../words.ts";
import { Chain, type Point } from "./chain.ts";
import { DRAG_PX } from "./right-button.ts";

/** Corners this close to another one are joined to it. */
const SNAP_M = 2.5;
/** If the preview ends further than this from the line, it was cut short. */
const CUT_M = 1.5;
/** The mouse has to move this far before the simulation is asked again. */
const MOVED_M = 0.05;
/** Between the bar and the corner below it, or the mouse, in pixels. */
const APART = 24;
const EDGE = 12;
const NOTHING: Laid = { sections: [] };
/** The part of the window that is left to the bar. Below it are the selected units. */
const ABOVE_UNITS = 0.78;

interface Spot {
  x: number;
  y: number;
}

export interface LineTarget {
  groundAt(x: number, y: number): { x: number; z: number } | undefined;
  /** The nearest of the same, finished or planned, if one is that close. */
  near(work: LineWork, x: number, z: number, reach: number): Point | undefined;
  /** Where a point on the ground is on the page. */
  onPage(x: number, z: number): Spot | undefined;
  preview(work: LineWork, line: Point[]): Promise<Laid>;
  kinds(): readonly UnitKind[];
  order(work: LineWork, line: Point[], queue: boolean): void;
  /** Called whenever the preview changed. */
  changed(): void;
}

/** What is drawn on the ground. */
export interface LinePreview {
  work: LineWork;
  /** What confirming would have done. */
  sure: readonly Section[];
  /** What the next click would add to that. */
  next: readonly Section[];
  /** The corners so far, or where the first one would be. */
  corners: readonly Point[];
}

export class LineTool {
  readonly #target: LineTarget;
  readonly #view: HTMLElement;
  readonly #text = make("b");
  readonly #hint = make("small");
  readonly #does = make("span");
  readonly #confirm = makeButton("main", this.#does, hint("dig"));
  readonly #back = make("span");
  readonly #cancel = makeButton("", this.#back, hint("away"));
  readonly #bar = make(
    "div",
    "",
    make("p", "", this.#text, " ", this.#hint),
    this.#confirm,
    this.#cancel,
  );
  /** Of the bar, in pixels. */
  #size = { width: 0, height: 0 };
  #active = false;
  #work = TRENCH;
  /** Where the mouse is on the page, if it is over the battlefield. */
  #pointer: Spot | undefined;
  /** Where the left button went down, and whether that began the line. */
  #pressed: (Spot & { began: boolean }) | undefined;
  /** The point on the ground that the line goes to at the moment. */
  #aim: Point | undefined;
  #chain = new Chain();
  #sure: Section[] = [];
  #next: Section[] = [];
  /** How much the player may have of it, by the last answer. */
  #limit: Laid = NOTHING;
  /** The line that is being looked at, and whether a newer one is waiting. */
  #asking = false;
  #stale = false;

  constructor(view: HTMLElement, target: LineTarget) {
    this.#target = target;
    this.#view = view;
    this.#bar.id = "trench";
    this.#bar.hidden = true;
    this.#confirm.addEventListener("click", (event) => this.confirm(event.shiftKey));
    this.#cancel.addEventListener("click", () => this.back());
    document.body.append(this.#bar);
    // Asking for its size once per frame would have the page laid out each time.
    new ResizeObserver(([entry]) => {
      const [box] = entry?.borderBoxSize ?? [];
      if (box) this.#size = { width: box.inlineSize, height: box.blockSize };
    }).observe(this.#bar);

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

  /** What is being planned, or was last. */
  get work(): LineWork {
    return this.#work;
  }

  get preview(): LinePreview {
    const { placed } = this.#chain;
    const corners = placed.length === 0 && this.#aim ? [this.#aim] : placed;
    return { work: this.#work, sure: this.#sure, next: this.#next, corners };
  }

  start(work = TRENCH): void {
    this.#active = true;
    this.#work = work;
    write(this.#does, work.words.does);
    this.#view.classList.add("planning");
    this.#clear();
  }

  stop(): void {
    this.#active = false;
    this.#view.classList.remove("planning");
    this.#clear();
  }

  confirm(queue: boolean): void {
    if (count(this.#sure, "open") === 0) return;
    this.#target.order(this.#work, this.#chain.sure, queue);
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
    // The buttons stay above the last corner, where the mouse can get to them.
    const last = this.#chain.pieces > 0 ? this.#chain.placed.at(-1) : undefined;
    const at = last ? this.#target.onPage(last[0], last[1]) : this.#pointer;
    show(this.#bar, this.#active && at !== undefined);
    if (!this.#active || !at) return;
    const { width, height } = this.#size;
    const x = last ? at.x - width / 2 : at.x + APART;
    const y = last ? at.y - height - APART : at.y + APART;
    const within = (v: number, most: number) => Math.round(Math.min(most, Math.max(EDGE, v)));
    const right = within(x, innerWidth - width - EDGE);
    const down = within(y, innerHeight * ABOVE_UNITS - height);
    this.#bar.style.transform = `translate(${right}px, ${down}px)`;
  }

  #clear(): void {
    this.#pressed = this.#aim = undefined;
    this.#chain = new Chain();
    this.#sure = [];
    this.#next = [];
    this.#limit = NOTHING;
    this.#describe();
    this.#target.changed();
  }

  #pointAt({ x, y }: Spot): Point | undefined {
    const at = this.#target.groundAt(x, y);
    return at && (this.#target.near(this.#work, at.x, at.z, SNAP_M) ?? [at.x, at.z]);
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
      const ask = async (line: Point[]): Promise<Laid> =>
        line.length > 1 || this.#work.limited ? this.#target.preview(this.#work, line) : NOTHING;
      const longer = line.length > sure.length;
      const [now, all] = await Promise.all([ask(sure), longer ? ask(line) : NOTHING]);
      // Cancelled, or begun afresh, while the question was on its way.
      if (this.#chain !== chain) continue;
      this.#sure = now.sections;
      // Both begin alike, with about one section for every metre.
      this.#next = all.sections.slice(now.sections.length);
      this.#limit = longer ? all : now;
      this.#describe(whyCut(sure, now), longer && whyCut(line, all) !== undefined);
      this.#target.changed();
    }
    this.#asking = false;
  }

  /** `full` is why the line cannot be longer, `fills` if the next click makes it so. */
  #describe(full?: string, fills = false): void {
    const { placed, pieces } = this.#chain;
    const following = pieces === 0;
    const { starts, toDo } = this.#work.words;
    const { left, most } = this.#limit;
    this.#bar.classList.toggle("following", following);
    write(this.#back, pieces > 1 ? "Take back" : "Cancel");
    if (left === 0 || (following && this.#sure.length === 0)) {
      const next = placed.length === 0 ? starts : "Click where it ends or turns";
      write(this.#text, left === 0 ? `Your side has all of its ${most} m already` : next);
      this.#hint.hidden = this.#confirm.hidden = true;
      return;
    }
    const [open, blocked] = [count(this.#sure, "open"), count(this.#sure, "blocked")];
    const parts = [open > 0 ? `${open} m ${toDo}` : `Nothing ${toDo} here`];
    if (blocked > 0) parts.push(`${blocked} m blocked`);
    parts.push(...this.#obstacles());
    if (full) parts.push(full);
    write(this.#text, `${parts.join(", ")}${full ? "" : ","}`);
    this.#hint.hidden = full !== undefined;
    write(this.#hint, following ? "click where it ends or turns" : this.#offer(fills));
    this.#confirm.hidden = open === 0;
  }

  /** Who is in the way, each once. */
  #obstacles(): string[] {
    const words = this.#sure.flatMap(({ obstacle }) => {
      const said = obstacle && inTheWay(obstacle, this.#target.kinds());
      return said ? [`${said.charAt(0).toLowerCase()}${said.slice(1)}`] : [];
    });
    return [...new Set(words)];
  }

  /** What the next click would do. */
  #offer(fills: boolean): string {
    if (this.#next.length === 0) return "click to add more";
    const more = count(this.#next, "open");
    if (more === 0) return `nothing more ${this.#work.words.toDo} there`;
    return `click to add ${fills ? "the last " : ""}${more} m`;
  }
}

/** Whoever stands on a section and will not leave blocks it like rock does. */
function count(sections: readonly Section[], state: "blocked" | "open"): number {
  const of = (section: Section) =>
    section.state === "open" && stays(section.obstacle) ? "blocked" : section.state;
  return sections.filter((section) => of(section) === state).length;
}

/** Why the simulation made less of a line than was asked for, if it did. */
function whyCut(line: readonly Point[], { left, most, sections }: Laid): string | undefined {
  if (left !== undefined && lengthOf(line) > left) return `then your side has all of its ${most} m`;
  const [end, last] = [line.at(-1), sections.at(-1)];
  const isCut = end && last && Math.hypot(end[0] - last.x, end[1] - last.z) > CUT_M;
  return isCut ? "as long as one can be" : undefined;
}

function lengthOf(line: readonly Point[]): number {
  return line.reduce((sum, [x, z], i) => {
    const [fromX, fromZ] = line[i - 1] ?? [x, z];
    return sum + Math.hypot(x - fromX, z - fromZ);
  }, 0);
}
