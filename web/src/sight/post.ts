/** What the player has to hold, and how that is going. */

import { icon } from "../icons.ts";
import type { BattleStatus } from "../sim/battle.ts";
import { make, measure, show, write } from "./dom.ts";

type Standing = Pick<BattleStatus, "post" | "overrun">;

/** `seconds` is how long the enemy has to have it to themselves. */
export function describePost(
  { post, overrun }: Standing,
  seconds: number,
): { words: string; tone: "calm" | "worry" | "alarm" } {
  if (post === "taken") {
    const left = Math.ceil((seconds * (100 - overrun)) / 100);
    return { words: `Enemy on the post, lost in ${left} s`, tone: "alarm" };
  }
  if (post === "contested") return { words: "The enemy is at the post", tone: "worry" };
  return { words: `The post is ours${overrun > 0 ? " again" : ""}`, tone: "calm" };
}

export class PostMark {
  readonly #words = make("b");
  readonly #mission = make("p");
  readonly #left = make("i");
  readonly #drain = make("span", "drain", this.#left);
  readonly element = make(
    "div",
    "post",
    icon("flag"),
    make("div", "", this.#words, this.#mission),
    this.#drain,
  );

  update(standing: Standing, seconds: number, mission: string): void {
    const { words, tone } = describePost(standing, seconds);
    write(this.#words, words);
    write(this.#mission, mission);
    this.element.classList.toggle("alarm", tone === "alarm");
    this.element.classList.toggle("worry", tone === "worry");
    show(this.#drain, standing.overrun > 0);
    measure(this.#left, 100 - standing.overrun);
  }
}
