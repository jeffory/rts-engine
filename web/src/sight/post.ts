/** What the player has to hold or to take, and how that is going. */

import { icon } from "../icons.ts";
import type { BattleStatus } from "../sim/battle.ts";
import { make, measure, show, write } from "./dom.ts";

type Standing = Pick<BattleStatus, "post" | "overrun">;

/**
 * `seconds` is how long the others have to have it to themselves. The standing is
 * that of whoever holds it, who is the enemy if it is not `ours`.
 */
export function describePost(
  { post, overrun }: Standing,
  seconds: number,
  ours = true,
): { words: string; tone: "calm" | "worry" | "alarm" } {
  const left = Math.ceil((seconds * (100 - overrun)) / 100);
  if (!ours) {
    const words = {
      ours: "The enemy holds the post",
      contested: "We fight for the post",
      taken: `We are on the post, won in ${left} s`,
    }[post];
    return { words, tone: "calm" };
  }
  if (post === "taken") {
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

  update(standing: Standing, seconds: number, mission: string, ours: boolean): void {
    const { words, tone } = describePost(standing, seconds, ours);
    write(this.#words, words);
    write(this.#mission, mission);
    this.element.classList.toggle("alarm", tone === "alarm");
    this.element.classList.toggle("worry", tone === "worry");
    show(this.#drain, standing.overrun > 0);
    measure(this.#left, ours ? 100 - standing.overrun : standing.overrun);
  }
}
