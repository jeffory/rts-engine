/** The health of a unit as a row of marks, one for each member it began with. */

import { make, measure } from "./dom.ts";

export type Level = "dead" | "bad" | "hurt" | "good";

/** The same steps as in the bars above units. */
export function levelOf(percent: number): Level {
  if (percent <= 0) return "dead";
  if (percent <= 35) return "bad";
  return percent <= 70 ? "hurt" : "good";
}

export class HealthScale {
  readonly element = make("span", "scale");
  readonly #shown: number[] = [];

  /** Health in percent, best first. The dead are those that are missing from it. */
  update(health: readonly number[], members: number): void {
    if (members !== this.#shown.length) this.#rebuild(members);
    for (let i = 0; i < members; i++) {
      const percent = health[i] ?? 0;
      if (percent === this.#shown[i]) continue;
      this.#shown[i] = percent;
      const part = this.element.children[i] as HTMLElement;
      part.className = levelOf(percent);
      measure(part, percent);
    }
  }

  #rebuild(members: number): void {
    this.#shown.length = 0;
    // Only vehicles are alone. Theirs lies down, as there is room for it.
    this.element.classList.toggle("alone", members === 1);
    for (let i = 0; i < members; i++) this.#shown.push(Number.NaN);
    this.element.replaceChildren(...this.#shown.map(() => make("i")));
  }
}
