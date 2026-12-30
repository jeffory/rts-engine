/** How a battle ended. The field can still be looked at behind it. */

import { drawing, HEXAGON } from "../icons.ts";
import { IN_MENU, keys } from "../keys.ts";
import { course } from "../match/course.ts";
import {
  courseOf,
  type Deed,
  deedsOf,
  describeMatchEnd,
  figuresOf,
  momentsOf,
  type Names,
} from "../match/report.ts";
import { calledIn } from "../match/stand.ts";
import { deedsOfBoth, describeWatchedEnd, figuresOfBoth } from "../match/watched.ts";
import { PLAYER } from "../player.ts";
import type { Report } from "../sim/module.ts";
import { make, makeButton } from "./dom.ts";
import { hint, hintAt } from "./key-hint.ts";
import { building, portrait } from "./pictures.ts";

/** What it says first: how it ended, and why. */
export function describeEnd(
  outcome: "won" | "lost",
  overrun: boolean,
  held: boolean,
): [title: string, how: string] {
  const nobody = "None of your soldiers are left.";
  if (held && outcome === "won") return ["You held the post", "The last wave is beaten."];
  if (held) return ["You lost the post", overrun ? "The enemy took it." : nobody];
  if (outcome === "lost") return ["The enemy kept the post", nobody];
  return ["You took the post", overrun ? "The enemy is driven off it." : "The enemy is beaten."];
}

/** The key for another battle does nothing for so long. It also lays smoke. */
const EARLY_MS = 1000;

function shownDeed({ picture, title, words }: Deed): HTMLElement {
  const shown =
    picture === "point"
      ? drawing(`<path d="${HEXAGON}"/>`, "0 0 24 24", "icon outline")
      : "unit" in picture
        ? portrait(picture.unit)
        : building(picture.building);
  return make("div", "", make("span", "who", shown), make("p", "", make("b", "", title), words));
}

export class EndPanel {
  readonly element = make("section");
  #since = 0;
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
        if (event.code === IN_MENU.again) {
          if (performance.now() - this.#since >= EARLY_MS) this.#use.again();
        } else if (event.code === IN_MENU.leave) this.#leave();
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

  /** `held` says whether the player had the post, and not the enemy. */
  show(outcome: "won" | "lost", overrun: boolean, { players, tick }: Report, held: boolean): void {
    const figures = players.map(({ player, lost, started }): [string, string] => [
      player === PLAYER ? "Your losses" : "Enemy losses",
      `${lost} of ${started}`,
    ]);
    const minutes = Math.round(tick / 20 / 60);
    figures.push(["Length", minutes === 1 ? "1 minute" : `${minutes} minutes`]);
    this.#fill(outcome, describeEnd(outcome, overrun, held), figures);
  }

  showMatch(outcome: "won" | "lost", { skirmish, tick }: Report, names: Names): void {
    if (!skirmish) return;
    const figures = figuresOf(outcome, skirmish, tick, PLAYER);
    const moments = momentsOf(outcome, skirmish, PLAYER, names);
    const deeds = deedsOf(outcome, skirmish, tick, PLAYER, names);
    this.#fill(outcome, describeMatchEnd(outcome, skirmish, names), figures, [
      // Of a match that was over at once there is nothing to draw.
      ...(tick > 0 ? [course(courseOf(skirmish, PLAYER), moments, tick, names.points.length)] : []),
      ...(deeds.length > 0 ? [make("div", "deeds", ...deeds.map(shownDeed))] : []),
    ]);
    this.element.classList.add("match");
  }

  /** For somebody who has only watched the match. */
  showWatched({ skirmish, tick }: Report, names: Names): void {
    if (!skirmish) return;
    const deeds = deedsOfBoth(skirmish, names).map(shownDeed);
    const told = describeWatchedEnd(skirmish, PLAYER, names);
    const more: HTMLElement[] = [];
    if (tick > 0) {
      const steps = courseOf(skirmish, PLAYER);
      more.push(course(steps, [], tick, names.points.length, calledIn(skirmish, PLAYER)));
    }
    if (deeds.length > 0) more.push(make("div", "deeds", ...deeds));
    this.#fill("won", told, figuresOfBoth(skirmish, tick), more, "Watch again");
    this.element.classList.add("match");
  }

  #fill(
    outcome: "won" | "lost",
    [title, how]: [string, string],
    figures: [name: string, value: string][],
    more: readonly HTMLElement[] = [],
    words = more.length > 0 ? "Play again" : "Fight again",
  ): void {
    const heading = make("h1", "", title);
    heading.id = "outcome-title";
    const rows = figures.map(([name, value]) =>
      make("div", "", make("dt", "", name), make("dd", "", value)),
    );

    const again = makeButton("main", words, hintAt(IN_MENU.again));
    again.addEventListener("click", this.#use.again);
    const leave = makeButton("", "Leave", hintAt(IN_MENU.leave));
    leave.addEventListener("click", () => this.#leave());
    const look = makeButton("", "Look at the field", hint("away"));
    look.addEventListener("click", () => this.hide());
    this.element.className = outcome;
    this.element.replaceChildren(
      heading,
      make("p", "", how),
      make("dl", "", ...rows),
      ...more,
      make("div", "ends", again, look, leave),
    );
    this.element.hidden = false;
    this.#since = performance.now();
  }
}
