/**
 * Selecting units and giving orders. Left button selects, right button sends.
 * Units that are sent by dragging look the way of the drag once they are there.
 * They go together, and a second click on the same place lets each go as fast as
 * it can.
 *
 * Browsers keep Ctrl+1 to Ctrl+8 for their own tabs, so groups are saved with
 * Shift. Ctrl works too wherever the browser lets it through.
 */

import { Again, DOUBLE_MS } from "./again.ts";
import { type FacingTarget, facing, type Ground } from "./facing.ts";
import { type Body, type Box, bodyAt, boxBetween, EnemyPick, unitsIn } from "./pick-units.ts";
import { DRAG_PX, type RightButton, type Spot } from "./right-button.ts";
import type { Selection } from "./selection.ts";

/** A right button that is let go sooner was a click, for which nothing is shown. */
const AIMING_MS = 150;

/** How an order is to be carried out. */
export interface How {
  /** They look towards this point when they get there. */
  towards: Ground | undefined;
  /** They stop to fight whoever they meet. */
  attack: boolean;
  /** After the orders already given. */
  queue: boolean;
  /** They go as fast as the slowest of them, and get there together. */
  together: boolean;
}

/** An order to go somewhere. */
export interface March extends How {
  at: Ground;
}

/** What an order given at a point on the page is about. */
export interface Goal {
  spot: Spot;
  at: Ground | undefined;
  enemy: number | undefined;
}

/** An order that is being given for as long as a button is down. */
interface Held extends Goal {
  /** What `MouseEvent.buttons` has for that button. */
  button: number;
  attack: boolean;
  /** Whether it began on a structure. */
  structure: boolean;
  /** By the clock of the page. */
  since: number;
  /** Whether it is anything but the second click on the same place. */
  together: boolean;
}

/** An order that was given with a click. */
interface Sent {
  at: Ground;
  attack: boolean;
  button: number;
  /** Who was selected. */
  version: number;
}

export interface CommandTarget extends FacingTarget {
  /** Everyone on the screen now. */
  bodies(): Body[];
  groundAt(x: number, y: number): Ground | undefined;
  /** Sends units there, to do whatever makes sense. */
  send(units: number[], goal: Goal, how: How): void;
  stop(units: number[]): void;
  /** How far away the structure at a point on the page is, or infinity. */
  wallAt(x: number, y: number): number;
  /** The unit inside the structure at a point on the page. */
  garrisonAt(x: number, y: number): number | undefined;
  /** Brings the selected units into view. */
  centre(units: number[]): void;
  /** A click that selects nothing because a tool has claimed the left button. */
  claimed(): boolean;
  /** Whether the mouse is in use for something other than orders. */
  busy(): boolean;
  /** Goes to the next unit that could work and has nothing to do. */
  nextIdle(): void;
  /** Selects everybody who fights. */
  wholeArmy(): void;
  /** Picks out the next kind of the selected units, or the one before. */
  nextKind(by: 1 | -1): void;
  planTrench(): void;
  planStructure(): void;
  /** Chooses a place to fire at. */
  planFire(): void;
  /** Goes ahead with what the current tool shows. */
  confirm(queue: boolean): void;
  /** Puts the current tool away. Returns false if there is none. */
  cancel(): boolean;
  /** Takes back the last step made with the current tool, or puts it away. */
  back(): boolean;
  /** Drops the trench or structure planned at a point on the page. */
  abandon(x: number, y: number): void;
}

const spotOf = ({ clientX, clientY }: PointerEvent): Spot => ({ x: clientX, y: clientY });

export class CommandInput {
  readonly #selection: Selection;
  readonly #target: CommandTarget;
  readonly #player: number;
  readonly #enemies: EnemyPick;
  readonly #frame = document.createElement("div");
  readonly #right: RightButton;
  #start: Spot | undefined;
  #held: Held | undefined;
  /** Whether Shift is down. */
  #shift = false;
  /** Whether the key that shows the health of everybody is down. */
  asksForAll = false;
  /** Whether V is. */
  #asksRange = false;
  readonly #sent = new Again<Sent>();
  #lastClick = { unit: -1, at: 0 };
  #lastGroup = { group: -1, at: 0 };
  #mouse: Spot | undefined;

  /**
   * The place on the page that an order would be about: where the mouse is over
   * the battlefield, or where the button went down while an order is given.
   */
  get pointer(): Spot | undefined {
    return this.#held ? this.#spotOf(this.#held) : this.#mouse;
  }

  /**
   * What the next click would be about, and whether they stop to fight on their
   * way there. While an order is being given it is about where that began, and
   * right after one it is about the same place again. There is none while a box
   * is drawn.
   */
  get goal(): (Goal & { attack: boolean }) | undefined {
    if (this.#held) return this.#held;
    if (!this.#frame.hidden) return undefined;
    if (!this.#mouse) return undefined;
    const sent = this.#sentAt(this.#mouse, performance.now());
    const attack = sent?.attack ?? (this.#aiming && this.#attacks);
    return { ...this.#goalAt(this.#mouse, sent), attack };
  }

  /**
   * The order to go somewhere that is being drawn with the mouse. Nothing while
   * it is no different from a click.
   */
  get march(): March | undefined {
    if (!this.#held || !this.#mouse) return undefined;
    const { at, enemy, structure, attack, together } = this.#held;
    if (!at || enemy !== undefined || structure) return undefined;
    const towards = facing(this.#target, at, this.#mouse);
    return towards && { at, towards, attack, queue: this.#shift, together };
  }

  /** Whether the player holds the key that shows how far they can shoot. */
  get asksRange(): boolean {
    return this.#asksRange;
  }

  /** Whether an order is being thought about, rather than given in one click. */
  aims(now: number): boolean {
    if (this.#aiming) return true;
    if (!this.#held) return false;
    return now - this.#held.since >= AIMING_MS || this.march !== undefined;
  }

  /** The unit under the mouse, whoever it belongs to. */
  get hovered(): number | undefined {
    if (!this.pointer) return undefined;
    const { x, y } = this.pointer;
    const body = bodyAt(this.#target.bodies(), x, y, this.#target.wallAt(x, y));
    return body?.unit ?? this.#target.garrisonAt(x, y);
  }

  /** Waiting for a click that says where to go. */
  #aiming = false;
  /** Whether they stop to fight on the way. */
  #attacks = true;
  readonly #surface: HTMLElement;

  constructor(
    view: HTMLElement,
    right: RightButton,
    selection: Selection,
    target: CommandTarget,
    player: number,
  ) {
    this.#surface = view;
    this.#right = right;
    this.#selection = selection;
    this.#target = target;
    this.#player = player;
    this.#enemies = new EnemyPick(player);
    this.#frame.id = "box";
    this.#frame.hidden = true;
    document.body.append(this.#frame);

    right.pressed = (event) => {
      // A tool that is in use has the left button and the keys. The right one
      // moves the camera or puts the tool away.
      if (selection.size === 0 || this.#aiming || target.busy()) return false;
      this.#hold(event, 2, false, this.#sentWith(event, 2));
      return true;
    };
    right.dropped = (event) => this.#drop(event);
    right.clicked = (event) => {
      const again = this.#held && !this.#held.together ? this.#held : undefined;
      this.#held = undefined;
      // A click that puts a tool away must not be taken for an order as well.
      if (this.#aiming) this.aim(false);
      else if (!target.cancel()) {
        const goal = again ?? { ...this.#goalAt(spotOf(event)), together: true };
        this.#send(goal, 2, false, event);
      }
    };
    view.addEventListener("pointerdown", (event) => {
      // After an order given with this button, it does not select yet.
      const sent = this.#sentWith(event, 1);
      if ((this.#aiming || sent) && event.button === 0) {
        view.setPointerCapture(event.pointerId);
        this.#hold(event, 1, sent?.attack ?? this.#attacks, sent);
        return;
      }
      if (event.button === 0 && !target.claimed()) {
        view.setPointerCapture(event.pointerId);
        this.#start = spotOf(event);
      }
    });
    view.addEventListener("pointermove", (event) => {
      this.#mouse = spotOf(event);
      this.#shift = event.shiftKey;
      // Nobody is told that it was let go while another button is down.
      if (this.#held && !(event.buttons & this.#held.button)) this.#held = undefined;
      if (this.#start) this.#draw(this.#dragged(event));
    });
    view.addEventListener("pointerup", (event) => {
      if (event.button === 0 && this.#held?.button === 1) {
        this.#drop(event);
        if (!event.shiftKey) this.aim(false);
        return;
      }
      if (event.button !== 0 || !this.#start) return;
      const box = this.#dragged(event);
      this.#start = undefined;
      this.#draw(undefined);
      if (box) this.#selectBox(box, event.shiftKey);
      else this.#click(event);
    });
    view.addEventListener("pointerleave", () => {
      this.#mouse = undefined;
    });
    view.addEventListener("pointercancel", () => {
      this.#start = this.#held = undefined;
      this.#draw(undefined);
    });
    addEventListener("blur", () => {
      this.#held = undefined;
      this.#shift = this.asksForAll = this.#asksRange = false;
    });
    addEventListener("keydown", (event) => {
      this.#shift = event.shiftKey;
      this.#key(event);
    });
    addEventListener("keyup", (event) => {
      this.#shift = event.shiftKey;
      if (event.code === "KeyH") this.asksForAll = false;
      if (event.code === "KeyV") this.#asksRange = false;
    });
  }

  /** Starts or stops waiting for a click that says where to go, or to attack. */
  aim(on: boolean, attack = true): void {
    this.#aiming = on && this.#selection.size > 0;
    this.#attacks = attack;
    if (on) this.#sent.forget();
    this.#surface.classList.toggle("aiming", this.#aiming);
  }

  get aiming(): boolean {
    return this.#aiming;
  }

  /** The order that the next click completes. */
  get awaiting(): "attack" | "move" | undefined {
    if (!this.#aiming) return undefined;
    return this.#attacks ? "attack" : "move";
  }

  #own(): Body[] {
    return this.#target.bodies().filter((body) => body.owner === this.#player);
  }

  /** The box so far, or nothing while it could still be a click. */
  #dragged(event: PointerEvent): Box | undefined {
    if (!this.#start) return undefined;
    const box = boxBetween(this.#start, spotOf(event));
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

  #click(event: PointerEvent): void {
    const own = this.#own();
    const { x, y } = spotOf(event);
    const garrison = this.#target.garrisonAt(x, y);
    const body =
      bodyAt(own, x, y, this.#target.wallAt(x, y)) ?? own.find(({ unit }) => unit === garrison);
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

  /** A second click is about exactly the same place as the first. */
  #goalAt(spot: Spot, first?: Sent): Goal {
    const wall = this.#target.wallAt(spot.x, spot.y);
    const enemy = this.#enemies.at(this.#target.bodies(), spot, wall);
    const again = enemy === undefined ? first?.at : undefined;
    return { spot, at: again ?? this.#target.groundAt(spot.x, spot.y), enemy };
  }

  /** The order that a click there would be the second one of. */
  #sentAt(spot: Spot, now: number): Sent | undefined {
    const sent = this.#sent.of(spot, now);
    return sent?.version === this.#selection.version ? sent : undefined;
  }

  #sentWith(event: PointerEvent, button: number): Sent | undefined {
    const sent = this.#sentAt(spotOf(event), event.timeStamp);
    return sent?.button === button ? sent : undefined;
  }

  /** Where it is on the page now. The camera may have moved. */
  #spotOf({ at, spot }: Goal): Spot {
    return (at && this.#target.onPage(at.x, at.z)) ?? spot;
  }

  #hold(event: PointerEvent, button: number, attack: boolean, first: Sent | undefined): void {
    this.#mouse = spotOf(event);
    const { x, y } = this.#mouse;
    const structure = this.#target.wallAt(x, y) < Number.POSITIVE_INFINITY;
    const since = performance.now();
    const goal = this.#goalAt(this.#mouse, first);
    this.#held = { ...goal, button, attack, structure, since, together: !first };
  }

  /** Gives the order that the button was held down for. */
  #drop(event: PointerEvent): void {
    if (!this.#held) return;
    this.#mouse = spotOf(event);
    const [held, towards] = [this.#held, this.march?.towards];
    this.#held = undefined;
    this.#send(held, held.button, held.attack, event, towards);
  }

  #send(
    goal: Goal & { together: boolean },
    button: number,
    attack: boolean,
    event: PointerEvent,
    towards?: Ground,
  ): void {
    this.#sent.forget();
    if (this.#selection.size === 0) return;
    const { units, version } = this.#selection;
    const { at, together } = goal;
    this.#target.send(units, goal, { towards, attack, queue: event.shiftKey, together });
    if (!at || towards) return;
    this.#sent.note(spotOf(event), event.timeStamp, { at, attack, button, version });
  }

  /** The button that is held down gives no order after all. */
  #giveUp(): void {
    this.#held = undefined;
    this.#right.forget();
  }

  #key(event: KeyboardEvent): void {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
      return;
    }
    const group = /^Digit([1-9])$/.exec(event.code)?.[1];
    if (event.code === "Tab") {
      this.#tab(event);
    } else if (group) {
      this.#group(Number(group), event);
    } else if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) {
      return;
    } else if (event.code === "KeyX" && this.#selection.size > 0) {
      this.#target.stop(this.#selection.units);
    } else if (event.code === "KeyF") {
      this.#giveUp();
      this.#target.cancel();
      this.aim(true);
    } else if (event.code === "KeyG") {
      this.#target.wholeArmy();
    } else if (event.code === "KeyH") {
      this.asksForAll = true;
    } else if (event.code === "KeyV") {
      this.#asksRange = true;
    } else if (event.code === "Period") {
      this.#target.nextIdle();
    } else if (event.code === "KeyT") {
      this.#giveUp();
      this.aim(false);
      this.#target.planTrench();
    } else if (event.code === "KeyB") {
      this.#giveUp();
      this.aim(false);
      this.#target.planStructure();
    } else if (event.code === "KeyZ") {
      this.#giveUp();
      this.aim(false);
      this.#target.planFire();
    } else if (event.code === "Enter") {
      this.#target.confirm(event.shiftKey);
    } else if (event.code === "Delete" || event.code === "Backspace") {
      if (this.pointer) this.#target.abandon(this.pointer.x, this.pointer.y);
    } else if (event.code === "Escape" && (this.#aiming || this.#held)) {
      this.#giveUp();
      this.aim(false);
    } else if (event.code === "Escape" && !this.#target.back()) {
      this.#selection.clear();
    }
  }

  /** The key goes from button to button as in any page, unless the units need it. */
  #tab(event: KeyboardEvent): void {
    const walking = event.target instanceof Element && event.target.closest("button, a");
    if (walking || this.#selection.size === 0) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    if (!event.repeat) this.#target.nextKind(event.shiftKey ? -1 : 1);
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
