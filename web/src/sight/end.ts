/** How a battle ended. The field can still be looked at behind it. */

import { IN_MENU, keys } from "../keys.ts";
import { PLAYER } from "../player.ts";
import type { Report } from "../sim/module.ts";
import { make, makeButton } from "./dom.ts";
import { hint, hintAt } from "./key-hint.ts";

export class EndPanel {
  readonly element = make("section");
  readonly #use: Readonly<Record<"again" | "leave", () => void>>;

  /** `leave` leads to the other battles. */
  constructor(use: Readonly<Record<"again" | "leave", () => void>>) {
    this.#use = use;
    this.element.id = "outcome";
    this.element.hidden = true;
    this.element.setAttribute("role", "dialog");
    this.element.setAttribute("aria-labelledby", "outcome-title");
    addEventListener(
      "keydown",
      (event) => {
        // A page may lie over it, and has the keyboard then.
        if (this.element.hidden || keys.resting) return;
        if (event.repeat || event.ctrlKey || event.metaKey) return;
        if (event.code === IN_MENU.again) this.#use.again();
        else if (event.code === IN_MENU.leave) this.#leave();
        else if (keys.wish(event) === "away") this.hide();
        // Tab walks to the buttons in here.
        else if (event.code !== "Tab") return;
        event.stopImmediatePropagation();
      },
      { capture: true },
    );
  }

  #leave(): void {
    this.hide();
    this.#use.leave();
  }

  hide(): void {
    this.element.hidden = true;
  }

  show(outcome: "won" | "lost", overrun: boolean, { players, tick }: Report): void {
    const title = make("h1", "", outcome === "won" ? "You held the post" : "You lost the post");
    title.id = "outcome-title";
    const how = {
      won: "The last wave is beaten.",
      lost: overrun ? "The enemy took it." : "None of your soldiers are left.",
    }[outcome];
    const figures = make("dl");
    const add = (name: string, value: string) => {
      figures.append(make("div", "", make("dt", "", name), make("dd", "", value)));
    };
    for (const { player, lost, started } of players) {
      add(player === PLAYER ? "Your losses" : "Enemy losses", `${lost} of ${started}`);
    }
    const minutes = Math.round(tick / 20 / 60);
    add("Length", minutes === 1 ? "1 minute" : `${minutes} minutes`);

    const again = makeButton("main", "Fight again", hintAt(IN_MENU.again));
    again.addEventListener("click", this.#use.again);
    const leave = makeButton("", "Leave", hintAt(IN_MENU.leave));
    leave.addEventListener("click", () => this.#leave());
    const look = makeButton("", "Look at the field", hint("away"));
    look.addEventListener("click", () => this.hide());
    this.element.className = outcome;
    this.element.replaceChildren(
      title,
      make("p", "", how),
      figures,
      make("div", "ends", again, look, leave),
    );
    this.element.hidden = false;
  }
}
