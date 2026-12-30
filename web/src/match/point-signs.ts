/**
 * A sign over each point: a crate seen from its corner if it is ours, the same
 * with a fang cut out if it is theirs, and an empty hexagon while nobody has it.
 * Nothing else on the page is a hexagon.
 */

import { drawing, HEXAGON, icon } from "../icons.ts";
import { make, name as nameIt, show, write } from "../sight/dom.ts";
import type { Lens } from "../sight/level-words.ts";
import { type Called, describePoint, happensAt, type PointView, type Whose } from "./stand.ts";

/** Above the ground, so that whoever stands there is below it, with their health. */
const UP_M = 5;

const other = (whose: Whose): Whose => (whose === "ours" ? "theirs" : "ours");
const RIM = ["glass", "track", "done"]
  .map((part) => `<path class="${part}" pathLength="100" d="${HEXAGON}"/>`)
  .join("");

class Sign {
  readonly #rim = drawing(RIM, "-1 -1 26 26", "rim");
  readonly #was = make("span", "was");
  readonly #will = make("span", "will");
  readonly #name = make("b", "name");
  readonly #happens = make("span", "happens");
  readonly #brings = make("span", "brings");
  readonly element = make(
    "div",
    "point-sign",
    make("span", "shape", this.#rim, this.#was, this.#will, icon("fire")),
    make("p", "", this.#name, this.#happens, this.#brings),
  );
  #at = "";
  #drawn = "";
  /** In percent. */
  #done = 0;

  constructor() {
    this.element.setAttribute("role", "img");
    this.element.hidden = true;
  }

  /** Call when something about it may have changed. */
  update(point: PointView, called?: Called): void {
    const { name, owner, taker, share, foughtOver, income } = point;
    nameIt(this.element, `${name}: ${describePoint(point, called)}`);
    write(this.#name, name);
    write(this.#happens, happensAt(point, called));
    write(this.#brings, `+${income} a minute`);
    const done = taker && !foughtOver ? Math.round(100 * share) : 0;
    if (done !== this.#done) this.element.style.setProperty("--done", String(done));
    this.#done = done;
    const drawn = `${owner} ${taker} ${foughtOver}`;
    if (drawn === this.#drawn) return;
    this.#drawn = drawn;
    this.element.dataset.owner = owner ?? "nobody";
    this.element.dataset.taker = foughtOver ? "both" : (taker ?? "");
    // Two can also fight over what nobody has yet.
    const [left, right] = foughtOver ? [owner ?? "ours", other(owner ?? "ours")] : [owner, taker];
    this.#was.replaceChildren(...(left ? [icon(left === "ours" ? "crate" : "fang")] : []));
    this.#will.replaceChildren(...(right ? [icon(right === "ours" ? "crate" : "fang")] : []));
    this.#was.dataset.whose = left ?? "";
    this.#will.dataset.whose = right ?? "";
  }

  /** `full` is with its name and what it brings. */
  place(at: { x: number; y: number } | undefined, full: boolean): void {
    show(this.element, at !== undefined);
    if (!at) return;
    const place = `${at.x.toFixed(1)}px ${at.y.toFixed(1)}px`;
    if (place !== this.#at) this.element.style.translate = place;
    this.#at = place;
    if (this.element.classList.contains("full") !== full) this.element.classList.toggle("full");
  }
}

export class PointSigns {
  readonly element = make("div");
  readonly #signs: Sign[] = [];
  #points: readonly PointView[] = [];

  constructor() {
    this.element.id = "point-signs";
  }

  /** `called` are the names of both sides, if neither is that of the player. */
  show(points: readonly PointView[], called?: Called): void {
    this.#points = points;
    while (this.#signs.length < points.length) {
      const sign = new Sign();
      this.#signs.push(sign);
      this.element.append(sign.element);
    }
    this.#signs.forEach((sign, i) => {
      const point = points[i];
      if (point) sign.update(point, called);
      else sign.place(undefined, false);
    });
  }

  /** Call once per drawn frame, with the point that the mouse is on, or with `all` of them. */
  frame(lens: Lens, pointed: string | undefined, all: boolean): void {
    this.#points.forEach(({ name, x, z }, i) => {
      const at = lens.sees(x, z) ? lens.onPage(x, z, UP_M) : undefined;
      this.#signs[i]?.place(at, all || name === pointed);
    });
  }
}
