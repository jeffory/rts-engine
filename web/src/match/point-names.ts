/** The names of the points over the field, and what happens to each of them. */

import { make, show, write } from "../sight/dom.ts";
import type { Lens } from "../sight/level-words.ts";
import { describePoint, type PointView } from "./stand.ts";

/** Above the flag. */
const UP_M = 6.5;

interface Sign {
  element: HTMLElement;
  name: HTMLElement;
  state: HTMLElement;
}

export class PointNames {
  readonly element = make("div");
  readonly #signs: Sign[] = [];
  #points: readonly PointView[] = [];

  constructor() {
    this.element.id = "point-names";
  }

  show(points: readonly PointView[]): void {
    this.#points = points;
    while (this.#signs.length < points.length) {
      const [name, state] = [make("b"), make("span")];
      const element = make("p", "point-name", make("span", "", name, state));
      this.#signs.push({ element, name, state });
      this.element.append(element);
    }
    this.#signs.forEach(({ element, name, state }, i) => {
      const point = points[i];
      if (!point) {
        show(element, false);
        return;
      }
      write(name, point.name);
      write(state, describePoint(point));
      element.dataset.owner = point.owner ?? "nobody";
      element.classList.toggle("restless", point.foughtOver || point.taker !== undefined);
    });
  }

  /** Call once per drawn frame. */
  frame(lens: Lens): void {
    this.#points.forEach(({ x, z }, i) => {
      const element = this.#signs[i]?.element;
      const at = lens.sees(x, z) ? lens.onPage(x, z, UP_M) : undefined;
      if (!element) return;
      show(element, at !== undefined);
      if (at) element.style.transform = `translate(${at.x}px, ${at.y}px)`;
    });
  }
}
