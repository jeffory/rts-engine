/**
 * Selecting units and giving orders. Left button selects, right button sends.
 * Units that are sent by dragging look the way of the drag once they are there.
 * They go together, and a second click on the same place lets each go as fast as
 * it can.
 *
 * Browsers keep Ctrl+1 to Ctrl+8 for their own tabs, so groups are saved with
 * Shift. Ctrl works too wherever the browser lets it through.
 */

import { keys } from "../keys.ts";
import { Again, DOUBLE_MS } from "./again.ts";
import { type FacingTarget, facing, type Ground } from "./facing.ts";
import {
  type Body,
  type Box,
  bodyAt,
  boxBetween,
  EnemyPick,
  LOOSE,
  unitsIn,
} from "./pick-units.ts";
import { DRAG_PX, type RightButton, type Spot } from "./right-button.ts";
import type { Selection } from "./selection.ts";

/** A right button that is let go sooner was a click, for which nothing is shown. */
const AIMING_MS = 150;

/**
 * What a click is for. With `attack` and `patrol` they stop to fight whoever
 * they meet, and with `guard` it is about one of their own units.
 */
export type Aim = "move" | "attack" | "patrol" | "guard";

/** How an order is to be carried out. */
export interface How {
  /** They look towards this point when they get there. */
  towards: Ground | undefined;
  aim: Aim;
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
  /** One of their own units, only while somebody to guard is being chosen. */
  friend?: number | undefined;
}

/** An order that is being given for as long as a button is down. */
interface Held extends Goal {
  /** What `MouseEvent.buttons` has for that button. */
  button: number;
  aim: Aim;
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
  aim: Aim;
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
  /** Whether anybody who is selected can be told this. */
  able(aim: Aim): boolean;
  /** What was asked for cannot be done. */
  refused(): void;
  /** Has them fall back, or lets the player `choose` where to. */
  fallBack(units: number[], choose: boolean): void;
  /** How far away the structure at a point on the page is, or infinity. */
  wallAt(x: number, y: number): number;
  /** The unit inside the structure at a point on the page. */
  garrisonAt(x: number, y: number): number | undefined;
  /** Brings the selected units into view. */
  centre(units: number[]): void;
  /** A click that met none of their units. */
  empty(x: number, y: number): void;
  /** A right-click while nobody is selected. */
  aside(x: number, y: number): void;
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
  /** Chooses a place for smoke. */
  planSmoke(): void;
  /** Goes ahead with what the current tool shows. */
  confirm(queue: boolean): void;
  /** Puts the current tool away. Returns false if there is none. */
  cancel(): boolean;
  /** Takes back the last step made with the current tool, or puts it away. */
  back(): boolean;
  /** Told when Escape has nothing to put away or to take back, and nobody is selected. */
  nothingLeft(): void;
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
  /** Whether the one that shows how far they shoot is. */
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
   * What the next click would be about, and what it is for. While an order is
   * being given it is about where that began, and right after one it is about
   * the same place again. There is none while a box is drawn.
   */
  get goal(): (Goal & { aim: Aim }) | undefined {
    if (this.#held) return this.#held;
    if (!this.#frame.hidden) return undefined;
    if (!this.#mouse) return undefined;
    const sent = this.#sentAt(this.#mouse, performance.now());
    const aim = sent?.aim ?? this.#aim ?? "move";
    return { ...this.#goalAt(this.#mouse, aim, sent), aim };
  }

  /**
   * The order to go somewhere that is being drawn with the mouse. Nothing while
   * it is no different from a click.
   */
  get march(): March | undefined {
    if (!this.#held || !this.#mouse) return undefined;
    const { at, enemy, structure, aim, together } = this.#held;
    if (aim === "patrol" || aim === "guard") return undefined;
    if (!at || enemy !== undefined || structure) return undefined;
    const towards = facing(this.#target, at, this.#mouse);
    return towards && { at, towards, aim, queue: this.#shift, together };
  }

  /** Whether the player holds the key that shows how far they can shoot. */
  get asksRange(): boolean {
    return this.#asksRange;
  }

  /** Whether an order is being thought about, rather than given in one click. */
  aims(now: number): boolean {
    if (this.#aim) return true;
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

  /** Waiting for a click that says where or whom, for this. */
  #aim: Aim | undefined;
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
      if (selection.size === 0 || this.#aim || target.busy()) return false;
      this.#hold(event, 2, "move", this.#sentWith(event, 2));
      return true;
    };
    right.dropped = (event) => this.#drop(event);
    right.clicked = (event) => {
      const again = this.#held && !this.#held.together ? this.#held : undefined;
      this.#held = undefined;
      // A click that puts a tool away must not be taken for an order as well.
      if (this.#aim) this.aim(undefined);
      else if (!target.cancel()) {
        const goal = again ?? { ...this.#goalAt(spotOf(event), "move"), together: true };
        this.#send(goal, 2, "move", event);
        if (selection.size === 0) target.aside(event.clientX, event.clientY);
      }
    };
    view.addEventListener("pointerdown", (event) => {
      // After an order given with this button, it does not select yet.
      const sent = this.#sentWith(event, 1);
      const aim = sent?.aim ?? this.#aim;
      if (aim && event.button === 0) {
        view.setPointerCapture(event.pointerId);
        this.#hold(event, 1, aim, sent);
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
        const { aim, friend } = this.#held;
        this.#drop(event);
        // There was nobody to guard. The next click may be better.
        const missed = aim === "guard" && friend === undefined;
        if (!event.shiftKey && !missed) this.aim(undefined);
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
      const wish = keys.released(event);
      if (wish === "health") this.asksForAll = false;
      if (wish === "range") this.#asksRange = false;
    });
  }

  /** Starts to wait for a click for this, or stops. */
  aim(aim: Aim | undefined): void {
    this.#aim = this.#selection.size > 0 ? aim : undefined;
    if (aim) this.#sent.forget();
    this.#surface.classList.toggle("aiming", this.#aim !== undefined);
  }

  get aiming(): boolean {
    return this.#aim !== undefined;
  }

  /** The order that the next click completes. */
  get awaiting(): Aim | undefined {
    return this.#aim;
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
    const body = this.#bodyIn(own, spotOf(event));
    const again =
      body?.unit === this.#lastClick.unit && event.timeStamp - this.#lastClick.at < DOUBLE_MS;
    this.#lastClick = { unit: body?.unit ?? -1, at: event.timeStamp };
    if (!body) {
      if (event.shiftKey) return;
      this.#selection.clear();
      this.#target.empty(event.clientX, event.clientY);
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

  /** Whoever of these is at a point on the page, also inside a structure there. */
  #bodyIn(bodies: readonly Body[], { x, y }: Spot, loose = 1): Body | undefined {
    const garrison = this.#target.garrisonAt(x, y);
    return (
      bodyAt(bodies, x, y, this.#target.wallAt(x, y), loose) ??
      bodies.find(({ unit }) => unit === garrison)
    );
  }

  /** Whom they could guard there. Nobody guards himself. */
  #friendAt(spot: Spot): number | undefined {
    const { units } = this.#selection;
    const others = this.#own().filter(({ unit }) => units.length > 1 || unit !== units[0]);
    return this.#bodyIn(others, spot, LOOSE)?.unit;
  }

  /** A second click is about exactly the same place as the first. */
  #goalAt(spot: Spot, aim: Aim, first?: Sent): Goal {
    const wall = this.#target.wallAt(spot.x, spot.y);
    const enemy = this.#enemies.at(this.#target.bodies(), spot, wall);
    const again = enemy === undefined ? first?.at : undefined;
    const friend = aim === "guard" ? this.#friendAt(spot) : undefined;
    return { spot, at: again ?? this.#target.groundAt(spot.x, spot.y), enemy, friend };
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

  #hold(event: PointerEvent, button: number, aim: Aim, first: Sent | undefined): void {
    this.#mouse = spotOf(event);
    const { x, y } = this.#mouse;
    const structure = this.#target.wallAt(x, y) < Number.POSITIVE_INFINITY;
    const since = performance.now();
    const goal = this.#goalAt(this.#mouse, aim, first);
    this.#held = { ...goal, button, aim, structure, since, together: !first };
  }

  /** Gives the order that the button was held down for. */
  #drop(event: PointerEvent): void {
    if (!this.#held) return;
    this.#mouse = spotOf(event);
    const [held, towards] = [this.#held, this.march?.towards];
    this.#held = undefined;
    this.#send(held, held.button, held.aim, event, towards);
  }

  #send(
    goal: Goal & { together: boolean },
    button: number,
    aim: Aim,
    event: PointerEvent,
    towards?: Ground,
  ): void {
    this.#sent.forget();
    if (this.#selection.size === 0) return;
    const { units, version } = this.#selection;
    const { at, together } = goal;
    this.#target.send(units, goal, { towards, aim, queue: event.shiftKey, together });
    if (!at || towards) return;
    this.#sent.note(spotOf(event), event.timeStamp, { at, aim, button, version });
  }

  /** The button that is held down gives no order after all. */
  #giveUp(): void {
    this.#held = undefined;
    this.#right.forget();
  }

  #key(event: KeyboardEvent): void {
    const [wish, group] = [keys.wish(event), keys.group(event)];
    if (wish === "kind") {
      this.#nextKind(event);
    } else if (group) {
      this.#group(group, event);
    } else if (event.repeat) {
      return;
    } else if (wish === "stop" && this.#selection.size > 0) {
      this.#target.stop(this.#selection.units);
    } else if (wish === "fallBack") {
      this.#giveUp();
      this.aim(undefined);
      this.#target.fallBack(this.#selection.units, event.shiftKey);
    } else if (wish === "attack" || wish === "patrol" || wish === "guard") {
      this.#giveUp();
      this.#target.cancel();
      const able = this.#selection.size === 0 || this.#target.able(wish);
      this.aim(able ? wish : undefined);
      if (!able) this.#target.refused();
    } else if (wish === "army") {
      this.#target.wholeArmy();
    } else if (wish === "health") {
      this.asksForAll = true;
    } else if (wish === "range") {
      this.#asksRange = true;
    } else if (wish === "idle") {
      this.#target.nextIdle();
    } else if (wish === "trench") {
      this.#giveUp();
      this.aim(undefined);
      this.#target.planTrench();
    } else if (wish === "bunker") {
      this.#giveUp();
      this.aim(undefined);
      this.#target.planStructure();
    } else if (wish === "fire") {
      this.#giveUp();
      this.aim(undefined);
      this.#target.planFire();
    } else if (wish === "smoke") {
      this.#giveUp();
      this.aim(undefined);
      this.#target.planSmoke();
    } else if (wish === "dig") {
      this.#target.confirm(event.shiftKey);
    } else if (wish === "giveUp") {
      if (this.pointer) this.#target.abandon(this.pointer.x, this.pointer.y);
    } else if (wish === "away" && (this.#aim || this.#held)) {
      this.#giveUp();
      this.aim(undefined);
    } else if (wish === "away" && !this.#target.back()) {
      if (this.#selection.size > 0) this.#selection.clear();
      else this.#target.nothingLeft();
    }
  }

  /** Tab goes from button to button as in any page, unless the units need it. */
  #nextKind(event: KeyboardEvent): void {
    if (this.#selection.size === 0) return;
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
