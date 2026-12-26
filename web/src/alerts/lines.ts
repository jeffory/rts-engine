/** The alerts as lines above the minimap, the last one next to it. A click goes there. */

import { type IconName, icon } from "../icons.ts";
import { explain, make, makeButton, show, write } from "../sight/dom.ts";
import type { UnitKind } from "../sim/module.ts";
import { counted, listed } from "../words.ts";
import { type Alert, isGrave } from "./log.ts";
import type { AlertKind } from "./lookout.ts";

const LOOKS: Readonly<Record<AlertKind, { picture: IconName; words: string }>> = {
  attack: { picture: "fire", words: "Under attack" },
  lost: { picture: "lost", words: "Lost" },
  bunker: { picture: "bunker", words: "Bunker in danger" },
  fallen: { picture: "bunker", words: "Bunker destroyed" },
  post: { picture: "flag", words: "Enemy on the post" },
  help: { picture: "arrive", words: "Reinforcements" },
  work: { picture: "hammer", words: "Work finished" },
};

type Kinds = readonly Pick<UnitKind, "name">[];

class Line {
  readonly #words = make("b");
  readonly #about = make("span", "about");
  readonly #key = make("kbd", "", "C");
  readonly element: HTMLButtonElement;

  constructor({ kind }: Alert, go: () => void) {
    const { picture, words } = LOOKS[kind];
    write(this.#words, words);
    const says = make("span", "says-what", this.#words, this.#about);
    this.element = makeButton(
      isGrave(kind) ? "alert grave" : "alert",
      icon(picture),
      says,
      this.#key,
    );
    explain(this.element, "Go there");
    this.element.addEventListener("click", go);
  }

  update({ units, percent }: Alert, kinds: Kinds, next: boolean): void {
    write(this.#about, percent === undefined ? listed(counted(units), kinds) : `${percent}% left`);
    show(this.#key, next);
  }
}

export class AlertLines {
  readonly element = make("section");
  readonly #list = make("div", "all");
  readonly #lines = new Map<number, Line>();
  readonly #go: (alert: Alert) => void;

  constructor(go: (alert: Alert) => void) {
    this.#go = go;
    this.element.id = "alerts";
    this.element.setAttribute("aria-label", "Alerts");
    this.#list.setAttribute("role", "log");
    this.element.append(this.#list);
  }

  /** `next` is where the key leads. */
  update(shown: readonly Alert[], next: Alert | undefined, kinds: Kinds): void {
    const ids = new Set(shown.map(({ id }) => id));
    for (const [id, { element }] of this.#lines) {
      if (ids.has(id)) continue;
      element.remove();
      this.#lines.delete(id);
    }
    shown.forEach((alert, i) => {
      let line = this.#lines.get(alert.id);
      if (!line) {
        line = new Line(alert, () => this.#go(alert));
        this.#lines.set(alert.id, line);
        this.#list.insertBefore(line.element, this.#list.children[i] ?? null);
      }
      line.update(alert, kinds, alert === next);
    });
  }
}
