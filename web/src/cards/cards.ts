/**
 * Cards that say what units and orders are for. One opens for what the mouse
 * rests on or what has the focus, or at once while a key is held.
 */

import { keys, type Wish } from "../keys.ts";
import { make } from "../sight/dom.ts";
import type { BattleInfo } from "../sim/module.ts";
import { buildingCard } from "./building-card.ts";
import { orderCard } from "./order-card.ts";
import { aside, type Block, beside, roomAt } from "./placing.ts";
import { type Point, Pointing } from "./pointing.ts";
import { partAt, partOf, type Subject, subjectOf } from "./subjects.ts";
import { unitCard } from "./unit-card.ts";

/** How often an open card, and what is below a mouse that rests, is looked at again. */
const REFRESH_MS = 150;
/** What makes a card move aside. It comes from above or below what is not named here. */
const KEPT_CLEAR = "#alerts, #minimap, #purse, #score, .corner, .ladder, .post, .sandbox";
/** Keys that are only held for something else. */
const HELD_WITH = ["Shift", "Control", "Alt", "Meta"];
/** Whoever pauses may do so to read in peace. */
const WHILE_READING: readonly (Wish | undefined)[] = ["pause", "slower", "faster", "sound"];

export interface Behind {
  /** The battlefield. */
  surface: HTMLElement;
  info(): BattleInfo | undefined;
  /** The kinds of units that the player has now. */
  mine(): ReadonlySet<number>;
  /** Whether the mouse is in use for something else. */
  busy(): boolean;
}

interface Open {
  /** What the card is for. */
  part: HTMLElement;
  card: HTMLElement;
  /** What it was made from. */
  from: string;
}

/** How wide the words really are. A block whose lines are broken takes all the room that it may. */
function widthOf(text: HTMLElement): number {
  const range = document.createRange();
  const ends = [...text.querySelectorAll("h3, p, dt, .seen")].map((part) => {
    range.selectNodeContents(part);
    return range.getBoundingClientRect().right;
  });
  return Math.max(...ends) - text.getBoundingClientRect().left;
}

function cardOf(subject: Subject, info: BattleInfo, mine: ReadonlySet<number>): HTMLElement {
  if (subject.about === "order") {
    return orderCard(subject.order, subject.able, info, subject.tunnels);
  }
  if (subject.about === "building") return buildingCard(subject.kind, info, subject.lacks);
  return unitCard(subject, info, mine);
}

export class Cards {
  readonly element = make("div", "cards");
  readonly #behind: Behind;
  readonly #pointing = new Pointing<HTMLElement>();
  #open: Open | undefined;
  #nextRefresh = 0;
  /** What was below the mouse when it was last looked for. */
  #found: { at: Point; until: number; part: HTMLElement | undefined } | undefined;

  constructor(behind: Behind) {
    this.#behind = behind;
    this.#listen();
    addEventListener("resize", () => {
      this.#nextRefresh = 0;
    });
  }

  /** Call once per drawn frame, after everything else on the page has changed. */
  frame(now: number): void {
    // Whoever uses a tool looks at the battlefield, and does so afterwards.
    const busy = this.#behind.busy();
    if (busy) this.#pointing.key();
    const part = busy ? undefined : this.#pointing.at(now, (at) => this.#find(at, now));
    if (part === this.#open?.part && now < this.#nextRefresh) return;
    this.#nextRefresh = now + REFRESH_MS;
    const info = this.#behind.info();
    const subject = part?.checkVisibility() ? subjectOf(part) : undefined;
    if (!part || !subject || !info) {
      this.#close();
      return;
    }
    const mine = this.#behind.mine();
    const from = JSON.stringify([subject, subject.about === "wave" ? [...mine] : []]);
    if (part !== this.#open?.part || from !== this.#open.from) {
      const fresh = !this.#open;
      this.#close();
      const card = cardOf(subject, info, mine);
      card.id = "card";
      card.role = "tooltip";
      card.classList.toggle("fresh", fresh);
      this.element.append(card);
      part.setAttribute("aria-describedby", card.id);
      this.#open = { part, card, from };
    }
    this.#place(this.#open as Open, subject);
  }

  #close(): void {
    this.#open?.part.removeAttribute("aria-describedby");
    this.#open?.card.remove();
    this.#open = undefined;
  }

  #find(at: Point, now: number): HTMLElement | undefined {
    const known = this.#found;
    if (known && known.at === at && now < known.until && known.part?.isConnected !== false) {
      return known.part;
    }
    const part = partAt(at, this.#behind.surface);
    this.#found = { at, until: now + REFRESH_MS, part };
    return part;
  }

  #listen(): void {
    const pointing = this.#pointing;
    const all = { capture: true, passive: true };
    const point = ({ clientX: x, clientY: y }: PointerEvent): Point => ({ x, y });
    addEventListener(
      "pointermove",
      (event) => pointing.move(point(event), event.buttons, performance.now()),
      all,
    );
    addEventListener("pointerdown", (event) => pointing.press(point(event)), all);
    for (const type of ["pointerup", "pointercancel"] as const) {
      addEventListener(type, () => pointing.letGo(performance.now()), all);
    }
    document.documentElement.addEventListener("pointerleave", () => pointing.leave());
    addEventListener("keydown", (event) => {
      const wish = keys.wish(event);
      if (wish === "range") pointing.hold(true);
      else if (event.key === "Tab" || HELD_WITH.includes(event.key)) return;
      else if (!WHILE_READING.includes(wish)) pointing.key();
    });
    addEventListener("keyup", (event) => {
      if (keys.released(event) === "range") pointing.hold(false);
    });
    addEventListener("blur", () => {
      pointing.hold(false);
      pointing.leave();
    });
    // A click never moves the focus, so this is the keyboard.
    addEventListener("focusin", ({ target }) => {
      pointing.focus(partOf(target as Element | null), performance.now());
    });
    addEventListener("focusout", () => pointing.focus(undefined, performance.now()));
  }

  #place({ part, card }: Open, subject: Subject): void {
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const box = part.getBoundingClientRect();
    const middle = (box.left + box.right) / 2;
    const clear = [...document.querySelectorAll(KEPT_CLEAR)]
      .filter((one) => !one.contains(part))
      .map((one) => one.getBoundingClientRect())
      .filter(({ width, height }) => width > 0 && height > 0)
      .map(({ left, top, right, bottom }) => ({
        left: left - rem,
        top,
        right: right + rem,
        bottom,
      }));
    const within = { left: rem / 2, right: innerWidth - rem / 2 };
    const put = (x: number, y: number) => {
      card.style.setProperty("--x", `${Math.round(x)}px`);
      card.style.setProperty("--y", `${Math.round(y)}px`);
    };

    if (subject.about === "order" || subject.about === "building") {
      const half = card.offsetWidth / 2;
      let y = box.top;
      let x = middle;
      // It may move to where the panel is higher, but not twice.
      for (let i = 0; i < 2; i++) {
        y = this.#topOf([x - half, x + half]) - 0.6 * rem;
        const [left, right] = roomAt(middle, y - card.offsetHeight, y, clear, within);
        x = Math.max(left + half, Math.min(middle, right - half));
      }
      put(x, y);
      return;
    }

    // The scale stands on the heads or on the whole panel, or hangs from the wave.
    const comes = subject.about === "wave";
    const inRow = part.closest(".line") !== null;
    const alone = !comes && subject.alone;
    const picture = (part.firstElementChild ?? part).getBoundingClientRect();
    const x = alone ? picture.right + 0.4 * rem : middle;
    const y = comes
      ? this.#below(box) + 0.9 * rem
      : this.#topOf(inRow ? undefined : [0, innerWidth]) - (inRow ? 0.3 : 1.2) * rem;
    const [scale, text] = [...card.children] as [HTMLElement, HTMLElement];
    const labels = [...scale.querySelectorAll("p")].map((label) => label.offsetWidth);
    const gap = 1.3 * rem;
    text.style.maxWidth = "";
    const size = {
      words: text.offsetWidth,
      least: 24 * rem,
      labels: Math.max(...labels) + 1.5 * rem,
      gap,
    };
    let where = { x, flip: false, words: size.words };
    // Narrower words are higher, which can bring them beside something else.
    for (let i = 0; i < 2; i++) {
      const [top, bottom] = comes ? [y, y + card.offsetHeight] : [y - card.offsetHeight, y];
      const room = roomAt(x, top, bottom, clear, within);
      // Above a whole panel it need not be right above what it is about.
      where = beside(comes || alone || inRow ? x : aside(x, size, room), size, room);
      text.style.maxWidth = `${Math.floor(where.words)}px`;
    }
    text.style.maxWidth = `${Math.ceil(widthOf(text)) + 1}px`;
    card.classList.toggle("flip", where.flip);
    put(where.x, y);
  }

  /** Whoever studies a wave may have paused the battle, which is said right below it. */
  #below({ bottom }: Block): number {
    const paused = document.querySelector(".paused");
    const lower = paused?.checkVisibility() ? paused.getBoundingClientRect().bottom : 0;
    return Math.max(bottom, lower);
  }

  /** How high the panel is: the heads in the row, or everything between two places. */
  #topOf(between?: [left: number, right: number]): number {
    const parts = between
      ? ".line .bust, .stand .bust, .facts, .orders, .says:not(:empty), .build-menu, .side"
      : ".line .bust, .line .above > :not([hidden], :empty)";
    const blocks: Block[] = [
      ...document.querySelectorAll(`:is(#selection, #quarters) :is(${parts})`),
    ]
      .filter((part) => part.checkVisibility())
      .map((part) => part.getBoundingClientRect());
    const [left, right] = between ?? [0, innerWidth];
    const tops = blocks.filter((block) => block.right > left && block.left < right);
    return Math.min(innerHeight, ...tops.map(({ top }) => top));
  }
}
