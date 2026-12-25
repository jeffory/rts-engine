/**
 * Selecting units and giving orders. Left button selects, right button sends.
 *
 * Browsers keep Ctrl+1 to Ctrl+8 for their own tabs, so groups are saved with
 * Shift. Ctrl works too wherever the browser lets it through.
 */

import { type Body, type Box, bodyAt, boxBetween, unitsIn } from "./pick-units.ts";
import { DRAG_PX, type RightButton } from "./right-button.ts";
import type { Selection } from "./selection.ts";

const DOUBLE_MS = 320;

export interface CommandTarget {
  /** Everyone on the screen now. */
  bodies(): Body[];
  groundAt(x: number, y: number): { x: number; z: number } | undefined;
  /** With `attack` they stop to fight whoever they meet. */
  move(units: number[], at: { x: number; z: number }, queue: boolean, attack: boolean): void;
  attack(units: number[], target: number, queue: boolean): void;
  stop(units: number[]): void;
  /**
   * Sends units to a structure, to do whatever makes sense there. Returns
   * false if there is none at that point on the page.
   */
  visit(units: number[], x: number, y: number, queue: boolean): boolean;
  /** How far away the structure at a point on the page is, or infinity. */
  wallAt(x: number, y: number): number;
  /** The unit inside the structure at a point on the page. */
  garrisonAt(x: number, y: number): number | undefined;
  /** Brings the selected units into view. */
  centre(units: number[]): void;
  /** A click that selects nothing because a tool has claimed the left button. */
  claimed(): boolean;
  planTrench(): void;
  planStructure(): void;
  /** Goes ahead with what the current tool shows. */
  confirm(queue: boolean): void;
  /** Puts the current tool away. Returns false if there is none. */
  cancel(): boolean;
  /** Takes back the last step made with the current tool, or puts it away. */
  back(): boolean;
  /** Drops the trench or structure planned at a point on the page. */
  abandon(x: number, y: number): void;
}

export class CommandInput {
  readonly #selection: Selection;
  readonly #target: CommandTarget;
  readonly #player: number;
  readonly #frame = document.createElement("div");
  #start: { x: number; y: number } | undefined;
  #lastClick = { unit: -1, at: 0 };
  #lastGroup = { group: -1, at: 0 };
  /** Where the mouse is over the battlefield, if it is. */
  pointer: { x: number; y: number } | undefined;
  /** The unit under the mouse, whoever it belongs to. */
  get hovered(): number | undefined {
    if (!this.pointer) return undefined;
    const { x, y } = this.pointer;
    const body = bodyAt(this.#target.bodies(), x, y, this.#target.wallAt(x, y));
    return body?.unit ?? this.#target.garrisonAt(x, y);
  }

  /** Waiting for a click that says where to attack. */
  #aiming = false;
  readonly #surface: HTMLElement;

  constructor(
    view: HTMLElement,
    right: RightButton,
    selection: Selection,
    target: CommandTarget,
    player: number,
  ) {
    this.#surface = view;
    this.#selection = selection;
    this.#target = target;
    this.#player = player;
    this.#frame.id = "box";
    this.#frame.hidden = true;
    document.body.append(this.#frame);

    right.clicked = (event) => {
      // A click that puts a tool away must not be taken for an order as well.
      if (this.#aiming) this.aim(false);
      else if (!target.cancel()) this.#send(event, false);
    };
    view.addEventListener("pointerdown", (event) => {
      if (this.#aiming && event.button === 0) {
        this.#send(event, true);
        if (!event.shiftKey) this.aim(false);
        return;
      }
      if (event.button === 0 && !target.claimed()) {
        view.setPointerCapture(event.pointerId);
        this.#start = { x: event.clientX, y: event.clientY };
      }
    });
    view.addEventListener("pointermove", (event) => {
      this.pointer = { x: event.clientX, y: event.clientY };
      if (this.#start) this.#draw(this.#dragged(event));
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button !== 0 || !this.#start) return;
      const box = this.#dragged(event);
      this.#start = undefined;
      this.#draw(undefined);
      if (box) this.#selectBox(box, event.shiftKey);
      else this.#click(event);
    });
    view.addEventListener("pointerleave", () => {
      this.pointer = undefined;
    });
    view.addEventListener("pointercancel", () => {
      this.#start = undefined;
      this.#draw(undefined);
    });
    addEventListener("keydown", (event) => this.#key(event));
  }

  /** Starts or stops waiting for a click that says where to attack. */
  aim(on: boolean): void {
    this.#aiming = on && this.#selection.size > 0;
    this.#surface.classList.toggle("aiming", this.#aiming);
  }

  get aiming(): boolean {
    return this.#aiming;
  }

  #own(): Body[] {
    return this.#target.bodies().filter((body) => body.owner === this.#player);
  }

  /** The box so far, or nothing while it could still be a click. */
  #dragged(event: PointerEvent): Box | undefined {
    if (!this.#start) return undefined;
    const box = boxBetween(this.#start, { x: event.clientX, y: event.clientY });
    const size = Math.max(box.right - box.left, box.bottom - box.top);
    return size > DRAG_PX ? box : undefined;
  }

  #draw(box: Box | undefined): void {
    this.#frame.hidden = !box;
    if (!box) return;
    const { style } = this.#frame;
    style.left = `${box.left}px`;
    style.top = `${box.top}px`;
    style.width = `${box.right - box.left}px`;
    style.height = `${box.bottom - box.top}px`;
  }

  #selectBox(box: Box, add: boolean): void {
    const units = unitsIn(this.#own(), box);
    if (add) this.#selection.add(units);
    else this.#selection.replace(units);
  }

  #bodyAt(bodies: readonly Body[], { clientX, clientY }: PointerEvent): Body | undefined {
    return bodyAt(bodies, clientX, clientY, this.#target.wallAt(clientX, clientY));
  }

  #click(event: PointerEvent): void {
    const own = this.#own();
    const garrison = this.#target.garrisonAt(event.clientX, event.clientY);
    const body = this.#bodyAt(own, event) ?? own.find(({ unit }) => unit === garrison);
    const again =
      body?.unit === this.#lastClick.unit && event.timeStamp - this.#lastClick.at < DOUBLE_MS;
    this.#lastClick = { unit: body?.unit ?? -1, at: event.timeStamp };
    if (!body) {
      if (!event.shiftKey) this.#selection.clear();
    } else if (again) {
      const alike = own.filter(
        ({ kind, x, y }) =>
          kind === body.kind && x >= 0 && y >= 0 && x <= innerWidth && y <= innerHeight,
      );
      const units = alike.map(({ unit }) => unit);
      if (event.shiftKey) this.#selection.add(units);
      else this.#selection.replace(units);
    } else if (event.shiftKey) {
      this.#selection.toggle([body.unit]);
    } else {
      this.#selection.replace([body.unit]);
    }
  }

  /** Sends the selected units to a point, or after an enemy that is there. */
  #send(event: PointerEvent, attack: boolean): void {
    if (this.#selection.size === 0) return;
    const { units } = this.#selection;
    const enemies = this.#target.bodies().filter((body) => body.owner !== this.#player);
    const enemy = this.#bodyAt(enemies, event);
    if (enemy) {
      this.#target.attack(units, enemy.unit, event.shiftKey);
      return;
    }
    if (this.#target.visit(units, event.clientX, event.clientY, event.shiftKey)) return;
    const at = this.#target.groundAt(event.clientX, event.clientY);
    if (at) this.#target.move(units, at, event.shiftKey, attack);
  }

  #key(event: KeyboardEvent): void {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
      return;
    }
    const group = /^Digit([1-9])$/.exec(event.code)?.[1];
    if (group) {
      this.#group(Number(group), event);
    } else if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
      return;
    } else if (event.code === "KeyX" && this.#selection.size > 0) {
      this.#target.stop(this.#selection.units);
    } else if (event.code === "KeyF") {
      this.#target.cancel();
      this.aim(true);
    } else if (event.code === "KeyT") {
      this.aim(false);
      this.#target.planTrench();
    } else if (event.code === "KeyB") {
      this.aim(false);
      this.#target.planStructure();
    } else if (event.code === "Enter") {
      this.#target.confirm(event.shiftKey);
    } else if (event.code === "Delete" || event.code === "Backspace") {
      if (this.pointer) this.#target.abandon(this.pointer.x, this.pointer.y);
    } else if (event.code === "Escape" && this.#aiming) {
      this.aim(false);
    } else if (event.code === "Escape" && !this.#target.back()) {
      this.#selection.clear();
    }
  }

  #group(group: number, event: KeyboardEvent): void {
    if (event.altKey || event.metaKey || event.repeat) return;
    if (event.ctrlKey || event.shiftKey) {
      event.preventDefault();
      if (this.#selection.size > 0) this.#selection.save(group);
      return;
    }
    if (!this.#selection.recall(group)) return;
    const again =
      group === this.#lastGroup.group && event.timeStamp - this.#lastGroup.at < DOUBLE_MS;
    this.#lastGroup = { group, at: event.timeStamp };
    if (again) this.#target.centre(this.#selection.units);
  }
}
