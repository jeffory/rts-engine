/** The health of a unit as a row of marks, one for each member it began with. */

import type { Tended } from "../sim/refuge.ts";
import { make, measure } from "./dom.ts";
import { mark } from "./pictures.ts";
import type { Companion } from "./roster.ts";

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
  /** What goes along with them, as a picture that fills up. */
  #along: { name: string; health: number; element: HTMLElement } | undefined;

  /**
   * Health in percent, best first. The dead are those that are missing from it.
   * Whoever is `coming` grows in the place of the first of them.
   */
  update(
    health: readonly number[],
    members: number,
    companion?: Companion,
    coming?: Pick<Tended, "companion" | "percent">,
  ): void {
    if (members !== this.#shown.length) this.#rebuild(members);
    if (companion?.name !== this.#along?.name) this.#bring(companion);
    if (companion && this.#along) {
      const comes = companion.health <= 0 && coming?.companion === true;
      const percent = comes ? -coming.percent - 1 : companion.health;
      if (percent !== this.#along.health) {
        this.#along.health = percent;
        this.#along.element.className = `along ${comes ? "coming" : levelOf(percent)}`;
        measure(this.#along.element, comes ? coming.percent : percent);
      }
    }
    for (let i = 0; i < members; i++) {
      const comes = coming?.companion === false && i === health.length;
      // Below nothing are those who are on their way.
      const percent = comes ? -coming.percent - 1 : (health[i] ?? 0);
      if (percent === this.#shown[i]) continue;
      this.#shown[i] = percent;
      const part = this.element.children[i] as HTMLElement;
      part.className = comes ? "coming" : levelOf(percent);
      measure(part, comes ? coming.percent : percent);
    }
  }

  #bring(companion: Companion | undefined): void {
    this.#along?.element.remove();
    this.#along = undefined;
    if (!companion) return;
    // The first one is pale, and the other is as high as its health.
    const element = make("span", "along", mark(companion.name), mark(companion.name));
    this.#along = { name: companion.name, health: Number.NaN, element };
    this.element.append(element);
  }

  #rebuild(members: number): void {
    this.#shown.length = 0;
    this.#along = undefined;
    // Only vehicles are alone. Theirs lies down, as there is room for it.
    this.element.classList.toggle("alone", members === 1);
    for (let i = 0; i < members; i++) this.#shown.push(Number.NaN);
    this.element.replaceChildren(...this.#shown.map(() => make("i")));
  }
}
