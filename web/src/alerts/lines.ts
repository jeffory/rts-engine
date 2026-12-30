/** The alerts as lines above the minimap, the last one next to it. A click goes there. */

import { type IconName, icon } from "../icons.ts";
import { explain, make, makeButton, show, write } from "../sight/dom.ts";
import { hint } from "../sight/key-hint.ts";
import { mark } from "../sight/pictures.ts";
import type { BattleInfo } from "../sim/module.ts";
import { counted, label, listed } from "../words.ts";
import { aboutPoint } from "./about-point.ts";
import { type Alert, isGrave } from "./log.ts";
import type { AlertKind } from "./lookout.ts";

/** Of a building, its name comes first, and it has its own sign. */
const LOOKS: Readonly<Record<AlertKind, { picture: IconName; words: string }>> = {
  attack: { picture: "fire", words: "Under attack" },
  lost: { picture: "lost", words: "Lost" },
  bunker: { picture: "bunker", words: "in danger" },
  fallen: { picture: "bunker", words: "destroyed" },
  post: { picture: "flag", words: "Enemy on the post" },
  help: { picture: "arrive", words: "Reinforcements" },
  work: { picture: "hammer", words: "Work finished" },
  better: { picture: "stripes2", words: "Better now" },
  raid: { picture: "bunker", words: "under attack" },
  tunnel: { picture: "fang", words: "of the enemy opens" },
  grown: { picture: "grow", words: "is ready" },
  learned: { picture: "stripes2", words: "now" },
  // What is said about points, their names decide. See `aboutPoint`.
  "point-ours": { picture: "crate", words: "" },
  "point-losing": { picture: "crate", words: "" },
  "point-lost": { picture: "fang", words: "" },
};
/** For how many seconds an answer of the page can be read. */
const SAID = 4;

type Known = Pick<BattleInfo, "unit_kinds" | "structures" | "levels">;

class Line {
  readonly #words = make("b");
  readonly #about = make("span", "about");
  readonly #key = hint("alert");
  readonly element: HTMLButtonElement;

  constructor(alert: Alert, { structures }: Known, go: () => void) {
    const { kind, built, place } = alert;
    const { picture, words } = LOOKS[kind];
    const building = structures[built ?? -1];
    const point = aboutPoint(alert);
    const what = building ? label(building.name, 1) : place;
    const own = what ? `${what} ${words}` : words;
    write(this.#words, point?.words ?? own);
    const says = make("span", "says-what", this.#words, this.#about);
    this.element = makeButton(
      isGrave(kind) ? "alert grave" : "alert",
      building ? mark(building.name) : icon(picture),
      says,
      this.#key,
    );
    explain(this.element, "Go there");
    this.element.addEventListener("click", go);
  }

  update(alert: Alert, { unit_kinds, levels }: Known, next: boolean): void {
    const { kind, units, percent, says } = alert;
    const top = levels.at(-1);
    if (kind === "better" && top) write(this.#words, `${label(top.name, 2)} now`);
    const who = listed(counted(units), unit_kinds);
    const more = says ?? aboutPoint(alert)?.more ?? who;
    write(this.#about, percent === undefined ? more : `${percent}% left`);
    show(this.#key, next);
  }
}

export class AlertLines {
  readonly element = make("section");
  readonly #list = make("div", "all");
  /** What the page answers when there is nothing on the field to see of it. */
  readonly #said = make("p", "said");
  readonly #lines = new Map<number, Line>();
  readonly #go: (alert: Alert) => void;
  #left = 0;

  constructor(go: (alert: Alert) => void) {
    this.#go = go;
    this.element.id = "alerts";
    this.element.setAttribute("aria-label", "Alerts");
    this.#list.setAttribute("role", "log");
    this.#said.setAttribute("role", "status");
    this.#said.hidden = true;
    this.element.append(this.#list, this.#said);
  }

  say(words: string): void {
    write(this.#said, words);
    this.#left = SAID;
  }

  /** `next` is where the key leads. */
  update(seconds: number, shown: readonly Alert[], next: Alert | undefined, known: Known): void {
    this.#left -= seconds;
    show(this.#said, this.#left > 0);
    const ids = new Set(shown.map(({ id }) => id));
    for (const [id, { element }] of this.#lines) {
      if (ids.has(id)) continue;
      element.remove();
      this.#lines.delete(id);
    }
    shown.forEach((alert, i) => {
      let line = this.#lines.get(alert.id);
      if (!line) {
        line = new Line(alert, known, () => this.#go(alert));
        this.#lines.set(alert.id, line);
        this.#list.insertBefore(line.element, this.#list.children[i] ?? null);
      }
      line.update(alert, known, alert === next);
    });
  }
}
