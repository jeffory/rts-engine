/** The menu during a battle: a few words over the field, in the manner of its end. */

import { IN_MENU, keys } from "../keys.ts";
import { make, makeButton, write } from "../sight/dom.ts";
import { hint, hintAt } from "../sight/key-hint.ts";
import { walk } from "./walk.ts";

/** These two throw the battle away, so they ask once more. */
type Grave = "again" | "leave";
const GRAVE: Readonly<Record<Grave, { words: string; sure: string }>> = {
  again: { words: "Start again", sure: "Really start again?" },
  leave: { words: "Leave", sure: "Really leave?" },
};

export interface MenuUse extends Record<Grave, () => void> {
  goOn(): void;
  settings(): void;
}

export class MenuPage {
  readonly element = make("section", "band");
  readonly #use: MenuUse;
  readonly #title = make("h1");
  readonly #how = make("p");
  readonly #grave: Readonly<Record<Grave, { button: HTMLElement; says: HTMLElement }>>;
  #over = false;
  /** Which of them has been asked about. */
  #asked: Grave | undefined;

  constructor(use: MenuUse) {
    this.#use = use;
    this.element.tabIndex = -1;
    this.element.setAttribute("role", "dialog");
    this.element.setAttribute("aria-label", "Menu");
    const goOn = makeButton("main", "Go on", hint("away"));
    goOn.addEventListener("click", use.goOn);
    const settings = makeButton("", "Settings and keys", hint("settings"));
    settings.addEventListener("click", use.settings);
    const grave = (which: Grave) => {
      const says = make("span");
      const button = makeButton("", says, hintAt(IN_MENU[which]));
      button.addEventListener("click", () => this.#press(which));
      return { button, says };
    };
    this.#grave = { again: grave("again"), leave: grave("leave") };
    const { again, leave } = this.#grave;
    this.element.append(
      this.#title,
      this.#how,
      make("div", "ends", goOn, again.button, settings, leave.button),
    );
  }

  /** `over` if it is won or lost already, so that nothing can be thrown away. */
  open(battle: string, over: boolean): void {
    this.#over = over;
    write(this.#title, battle);
    write(this.#how, over ? "The battle is over." : "The battle stands still.");
    this.#ask(undefined);
  }

  key(event: KeyboardEvent): void {
    if (event.repeat) return;
    const wish = keys.released(event);
    if (wish === "away") {
      if (this.#asked) this.#ask(undefined);
      else this.#use.goOn();
    } else if (wish === "settings") this.#use.settings();
    else if (event.code === IN_MENU.again) this.#press("again");
    else if (event.code === IN_MENU.leave) this.#press("leave");
    else walk(this.element, event);
  }

  #press(which: Grave): void {
    if (this.#over || this.#asked === which) this.#use[which]();
    else this.#ask(which);
  }

  #ask(which: Grave | undefined): void {
    this.#asked = which;
    for (const name of ["again", "leave"] as const) {
      const { button, says } = this.#grave[name];
      write(says, name === which ? GRAVE[name].sure : GRAVE[name].words);
      button.classList.toggle("sure", name === which);
    }
  }
}
